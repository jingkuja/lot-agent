#!/usr/bin/env python3
"""Generate or edit images using the TokenHub Images API."""

import argparse
import base64
import http.client
import json
import os
import re
import sys
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


BASE_URL = "https://tokenhub.wetok.ai/v1/images"
MODEL = "gpt-image-2.5-sunburst"
MAX_REFERENCES = 5
API_TIMEOUT_SECONDS = 900


class ImageError(Exception):
  pass


class RejectRedirects(HTTPRedirectHandler):
  """Keep the bearer token scoped to the configured TokenHub endpoint."""

  def redirect_request(self, req, fp, code, msg, headers, newurl):
    return None


def parse_args():
  parser = argparse.ArgumentParser(description="Generate or edit images with TokenHub.")
  parser.add_argument("operation", choices=("generate", "edit"))
  parser.add_argument("--prompt", required=True)
  parser.add_argument("--image", action="append", type=Path, default=[], help="Reference image path. Repeat for multiple images.")
  parser.add_argument("--size", default="1024x1024")
  parser.add_argument("--n", type=int, default=1, help="Number of images to request.")
  parser.add_argument("--output-dir", type=Path, default=Path("output/tokenhub-images"))
  args = parser.parse_args()

  if not args.prompt.strip():
    parser.error("请填写图片提示词。")
  if args.operation == "edit" and not 1 <= len(args.image) <= MAX_REFERENCES:
    parser.error(f"修图需要通过 --image 指定 1 至 {MAX_REFERENCES} 张参考图。")
  if args.operation == "generate" and args.image:
    parser.error("请使用 edit 模式传入参考图。")
  if not re.fullmatch(r"[1-9][0-9]*x[1-9][0-9]*", args.size) or args.n < 1:
    parser.error("请使用有效尺寸（例如 1024x1024）及正整数张数。")
  return args


def image_subtype(content):
  if content.startswith(b"\x89PNG\r\n\x1a\n"):
    return "png"
  if content.startswith(b"\xff\xd8\xff"):
    return "jpeg"
  if content.startswith(b"RIFF") and content[8:12] == b"WEBP":
    return "webp"
  return None


def encode_reference(path):
  try:
    path = path.expanduser()
    if not path.is_file():
      raise OSError
    content = path.read_bytes()
  except (OSError, RuntimeError):
    raise ImageError(f"无法读取参考图 {path.name}。请检查文件路径和权限。") from None

  subtype = image_subtype(content)
  if subtype not in ("png", "jpeg"):
    raise ImageError(f"参考图 {path.name} 需要使用 PNG 或 JPEG 格式。")
  encoded = base64.b64encode(content).decode("ascii")
  return f"data:image/{subtype};base64,{encoded}"


def request_images(endpoint, payload, api_key):
  request = Request(
    f"{BASE_URL}/{endpoint}",
    data=json.dumps(payload).encode("utf-8"),
    headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
    method="POST",
  )
  try:
    with build_opener(RejectRedirects()).open(request, timeout=API_TIMEOUT_SECONDS) as response:
      return json.load(response)
  except HTTPError as error:
    error.close()
    if error.code in (401, 403):
      hint = "请检查 API Key 及其模型权限。"
    elif error.code == 402:
      hint = "请检查账户余额和 Key 的可用额度。"
    elif error.code == 429:
      hint = "请检查账户额度或等待限流恢复。"
    elif error.code in (400, 413, 422):
      hint = "请检查提示词、参考图、尺寸和张数。"
    else:
      hint = "请查看 TokenHub 的请求记录。"
    raise ImageError(f"TokenHub 请求失败（HTTP {error.code}）。{hint}") from None
  except (URLError, OSError, http.client.HTTPException):
    raise ImageError("连接超时或中断，处理结果尚未确认。请查看 TokenHub 的请求记录。") from None
  except ValueError:
    raise ImageError("TokenHub 返回了无法读取的图片数据。") from None


def decode_image(value):
  if not isinstance(value, str) or not value:
    return None
  value = value.strip()
  if value.startswith("data:"):
    header, separator, value = value.partition(",")
    if not separator or not header.startswith("data:image/") or not header.endswith(";base64"):
      return None
  try:
    content = base64.b64decode(value, validate=True)
  except ValueError:
    return None
  subtype = image_subtype(content)
  return (content, subtype) if subtype else None


def https_image_url(value):
  if not isinstance(value, str) or any(char.isspace() for char in value):
    return None
  try:
    url = urlsplit(value)
  except ValueError:
    return None
  if url.scheme == "https" and url.hostname and url.username is None:
    return value
  return None


def collect_images(response, output_dir):
  data = response.get("data") if isinstance(response, dict) else None
  if not isinstance(data, list):
    raise ImageError("TokenHub 没有返回可用的图片。")

  images = []
  created_paths = []
  try:
    for item in data:
      if not isinstance(item, dict):
        continue
      url = item.get("url")
      if isinstance(url, str):
        url = url.strip()
      decoded = decode_image(item.get("b64_json"))
      if not decoded and isinstance(url, str) and url.startswith("data:"):
        decoded = decode_image(url)
      if decoded:
        content, subtype = decoded
        output_dir.mkdir(parents=True, exist_ok=True)
        with NamedTemporaryFile(dir=output_dir, prefix="tokenhub-", suffix=f".{subtype}", delete=False) as output:
          path = Path(output.name)
          created_paths.append(path)
          output.write(content)
        images.append({"path": str(path)})
      elif link := https_image_url(url):
        images.append({"url": link})
  except (OSError, KeyboardInterrupt) as error:
    for path in created_paths:
      try:
        path.unlink()
      except OSError:
        pass
    if isinstance(error, KeyboardInterrupt):
      raise
    raise ImageError("TokenHub 已返回图片，但保存失败。请检查输出目录的写入权限。") from None

  if not images:
    raise ImageError("TokenHub 没有返回可用的图片。")
  return images


def main():
  args = parse_args()
  api_key = os.environ.get("NEW_API_KEY", "").strip()
  if not api_key or any(not "!" <= char <= "~" for char in api_key):
    raise ImageError("请在客户端的运行环境中设置有效的 NEW_API_KEY。")

  payload = {"model": MODEL, "prompt": args.prompt, "size": args.size, "n": args.n}
  endpoint = "generations"
  if args.operation == "edit":
    endpoint = "edits"
    payload["image"] = [encode_reference(path) for path in args.image]

  try:
    output_dir = args.output_dir.expanduser().absolute()
  except (OSError, RuntimeError):
    raise ImageError("请检查输出目录路径。") from None
  response = request_images(endpoint, payload, api_key)
  images = collect_images(response, output_dir)
  print(json.dumps({"images": images}))


if __name__ == "__main__":
  try:
    main()
  except ImageError as error:
    print(error, file=sys.stderr)
    sys.exit(1)
  except KeyboardInterrupt:
    print("操作已取消，TokenHub 的处理状态请查看请求记录。", file=sys.stderr)
    sys.exit(130)
