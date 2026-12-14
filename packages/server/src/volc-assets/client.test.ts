import { describe, expect, it, vi } from "vitest";
import { signVolcAssetRequest, VolcAssetsClient } from "./client.js";

const response = (result: unknown) => Response.json({ ResponseMetadata: { RequestId: "request" }, Result: result });

function setup() {
  const fetcher = vi.fn<typeof fetch>();
  const client = new VolcAssetsClient("https://gateway.example/v1/", "user-key", new AbortController().signal, fetcher);
  return { client, fetcher };
}

describe("Ark material gateway", () => {
  it("looks up exact group names across pages and creates an AIGC group when needed", async () => {
    const { client, fetcher } = setup();
    fetcher.mockResolvedValueOnce(response({ Items: [{ Id: "group-other", Name: "lotagent-amy2" }], NextToken: "next" }))
      .mockResolvedValueOnce(response({ Items: [{ Id: "group-amy", Name: "lotagent-amy" }] }))
      .mockResolvedValueOnce(response({ Id: "group-new" }));
    await expect(client.findGroup("lotagent-amy")).resolves.toBe("group-amy");
    await expect(client.createGroup("lotagent-new")).resolves.toBe("group-new");
    expect(fetcher).toHaveBeenNthCalledWith(2, "https://gateway.example/api/v3/assets?Action=ListAssetGroups&Version=2024-01-01",
      expect.objectContaining({
        headers: { "Content-Type": "application/json", Authorization: "Bearer user-key" },
        body: JSON.stringify({ Filter: { GroupType: "AIGC", Name: "lotagent-amy" }, MaxResults: 100, NextToken: "next" }),
      }));
    expect(fetcher.mock.calls[2][1]?.body).toBe(JSON.stringify({ Name: "lotagent-new", GroupType: "AIGC" }));
  });

  it("submits media with its type, reads readiness and deletes by the returned ID", async () => {
    const { client, fetcher } = setup();
    fetcher.mockResolvedValueOnce(response({ Id: "asset-1" }))
      .mockResolvedValueOnce(response({ Status: "Processing" })).mockResolvedValueOnce(response({ Status: "Active" }))
      .mockResolvedValueOnce(response({}));
    await expect(client.createAsset("group-amy", "local-id", "Audio", "https://files.example/audio")).resolves.toBe("asset-1");
    await expect(client.status("asset-1")).resolves.toBe("Processing");
    await expect(client.status("asset-1")).resolves.toBe("Active");
    await client.deleteAsset("asset-1");
    expect(fetcher.mock.calls[0][1]?.body).toBe(JSON.stringify({
      GroupId: "group-amy", Name: "local-id", AssetType: "Audio", URL: "https://files.example/audio",
    }));
    expect(fetcher).toHaveBeenNthCalledWith(4, "https://gateway.example/api/v3/assets?Action=DeleteAsset&Version=2024-01-01",
      expect.objectContaining({ body: '{"Id":"asset-1"}' }));
  });

  it("distinguishes uncertain creates from explicitly rejected requests", async () => {
    const { client, fetcher } = setup();
    fetcher.mockRejectedValueOnce(new Error("timeout"))
      .mockResolvedValueOnce(Response.json({ ResponseMetadata: { Error: { Code: "InvalidParameter" } } }, { status: 400 }));
    await expect(client.createGroup("lotagent-amy")).rejects.toThrow("timeout");
    await expect(client.createGroup("lotagent-amy")).rejects.toMatchObject({ rejected: true, status: 400 });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});

describe("Volcengine Ark IAM asset signing", () => {
  it("matches official China and International HMAC-SHA256 signing vectors", () => {
    const china = signVolcAssetRequest({
      host: "ark.cn-beijing.volcengineapi.com",
      region: "cn-beijing",
      action: "GetAsset",
      body: '{"Id":"asset-1","ProjectName":"video-project"}',
      accessKey: "ak-test",
      secretKey: "example-signing-secret",
      xDate: "20260406T123456Z",
    });
    expect(china.signature).toBe("1acae91e828f1af0435b705d0bf6bb8369e338d2c56c81bb9d6933f492b2dacf");
    expect(china.url).toBe("https://ark.cn-beijing.volcengineapi.com/?Action=GetAsset&Version=2024-01-01");
    expect(china.headers.Authorization).toBe(
      "HMAC-SHA256 Credential=ak-test/20260406/cn-beijing/ark/request, "
      + "SignedHeaders=content-type;host;x-content-sha256;x-date, "
      + "Signature=1acae91e828f1af0435b705d0bf6bb8369e338d2c56c81bb9d6933f492b2dacf",
    );

    const intl = signVolcAssetRequest({
      host: "ark.ap-southeast-1.byteplusapi.com",
      action: "GetAsset",
      body: '{"Id":"asset-1","ProjectName":"video-project"}',
      accessKey: "ak-test",
      secretKey: "example-signing-secret",
      xDate: "20260406T123456Z",
    });
    expect(intl.signature).toBe("a7650fc6c536645fc8ed88389225b3f918460eaf9aa8f1cfb074274561fb4be0");
    expect(intl.headers.Host).toBe("ark.ap-southeast-1.byteplusapi.com");
  });

  it("signs VolcAssetsClient requests with HMAC-SHA256 when accessKey and secretKey are supplied", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(response({ Id: "asset-iam" }));
    const client = new VolcAssetsClient({
      accessKey: "ak-live",
      secretKey: "sk-live",
      assetHost: "ark.cn-beijing.volcengineapi.com",
      signal: new AbortController().signal,
      fetchImpl: fetcher,
    });
    await expect(client.createAsset("group-1", "name-1", "Image", "https://files.example/a.png")).resolves.toBe("asset-iam");
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe("https://ark.cn-beijing.volcengineapi.com/?Action=CreateAsset&Version=2024-01-01");
    const headers = init?.headers as Record<string, string>;
    expect(headers.Authorization).toMatch(/^HMAC-SHA256 Credential=ak-live\/\d{8}\/cn-beijing\/ark\/request,/);
    expect(headers["X-Content-Sha256"]).toMatch(/^[a-f0-9]{64}$/);
    expect(headers["X-Date"]).toMatch(/^\d{8}T\d{6}Z$/);
  });
});
