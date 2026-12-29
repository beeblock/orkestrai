// Reviewed archive identities are shared by the downloader and the release gate.
// Never learn a new checksum automatically from the network.
export const PARAKEET = Object.freeze({
  id: 'parakeet-tdt-v3-int8',
  url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8.tar.bz2',
  dir: 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8',
  sizeMb: 487,
  required: ['encoder.int8.onnx', 'encoder.int8.weights', 'decoder.int8.onnx', 'joiner.int8.onnx', 'tokens.txt'],
  assetId: 939750547,
  archiveBytes: 488140948,
  sha256: '45894326b0394a80b928be7f80dad937e94275acd0ebbd8de356c95f4d539f9d',
});

export const SUPERTONIC = Object.freeze({
  id: 'sherpa-onnx-supertonic-3-tts-int8-2026-05-11',
  url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/sherpa-onnx-supertonic-3-tts-int8-2026-05-11.tar.bz2',
  dir: 'sherpa-onnx-supertonic-3-tts-int8-2026-05-11',
  sizeMb: 129,
  required: ['duration_predictor.int8.onnx', 'text_encoder.int8.onnx', 'vector_estimator.int8.onnx', 'vocoder.int8.onnx', 'tts.json', 'unicode_indexer.bin', 'voice.bin'],
  assetId: 418881054,
  archiveBytes: 128774318,
  sha256: '82fa96f91c4ef8abaae3a14a3f4153facf88bed821d1f7331cec2700f432c427',
});
