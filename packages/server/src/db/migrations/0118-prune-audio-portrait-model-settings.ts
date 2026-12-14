import type { Migration } from "../migration-runner.js";

export const pruneAudioPortraitModelSettings: Migration = {
  version: 118,
  name: "prune-audio-portrait-model-settings",
  async up(client) {
    await client.query(`
      DELETE FROM model_defaults
      WHERE scene IN (
        'llm_marketing',
        'llm_vision',
        'video_portrait_image',
        'video_portrait_video',
        'audio_tts',
        'audio_asr'
      );

      DELETE FROM model_providers
      WHERE category = 'audio'
        OR protocol IN ('dashscope-portrait', 'dashscope-audio', 'openai-audio');

      ALTER TABLE model_providers
        DROP CONSTRAINT IF EXISTS model_providers_category_check;

      ALTER TABLE model_providers
        ADD CONSTRAINT model_providers_category_check
        CHECK (category IN ('llm', 'image', 'video'));
    `);
  },
};
