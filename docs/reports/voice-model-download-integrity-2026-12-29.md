# Voice model download integrity — 0.60.2

## Confirmed cause

New voice setup in 0.60.1 downloads the Parakeet ASR archive but rejects its
SHA-256. The vendor replaced that archive on December 25, 2026 while retaining
the download URL. The app still pins the previous archive. This is independent
of microphone permissions, provider accounts and the user's operating system.

- Vendor: `k2-fsa/sherpa-onnx`, release `asr-models`.
- Reviewed current asset: `939750547`, created `2026-12-25T09:31:47Z`.
- Actual downloaded bytes: `488140948`.
- Previous SHA-256: `5793d0fd397c5778d2cf2126994d58e9d56b1be7c04d13c7a15bb1b4eafb16bf`.
- Reviewed SHA-256: `45894326b0394a80b928be7f80dad937e94275acd0ebbd8de356c95f4d539f9d`.
- Supertonic asset `418881054`, size `128774318`, remains unchanged.

The complete download was streamed through SHA-256 locally and matched the
vendor's exact metadata. The replacement has external `encoder.int8.weights`
beside the ONNX files; normal full-archive extraction includes those weights.

## Fix and prevention

The downloader and the new CI gate share `voice-models.mjs`. The runtime still
hashes actual bytes, rejects corrupt archives and removes failed partial files.
Existing `.complete` markers retain installed models without a forced download.

`node scripts/validate-voice-model-downloads.mjs` checks both exact vendor asset
IDs, filenames, uploaded state, sizes, download URLs and SHA-256 values. It
does not download weights, adopt new checksums or modify files. A changed or
missing asset fails CI before the full suite/build. The optional CI token is
sent only to the fixed GitHub API origin with redirects disabled; it never
enters a result, model definition, archive URL or persisted app data.

This gate detects vendor drift at release time. It does not make third-party
hosting immutable or guarantee future availability after publication.

## Verification before CI

- The new metadata regression failed with the old Parakeet checksum and passed
  with the reviewed checksum. Changes to identity, filename, state, size, URL,
  digest, missing assets and HTTP errors remain rejected.
- Seven focused voice test files: **51 passed**.
- Six voice/release/docs/tour/audit test files: **90 passed** (overlap with the
  focused set; these are not 141 distinct tests).
- Actual new model inference under real Node on macOS arm64, using the app's
  unchanged `voice-worker.mjs`: a 3.845-second vendor speech sample was
  transcribed successfully after resampling from 24 kHz to 16 kHz.
- Existing-model reuse and corrupt-download removal are covered with isolated
  temporary directories; no owner models, conversations or app sessions changed.
- Fresh dependency audit: **0 blocking, 2 existing guarded advisories**. Exact
  mitigations were re-reviewed for 0.60.2 through December 31 UTC; older windows
  and accepted advisory identities are unchanged. No upstream security fix is
  claimed.

Local verification is not a live Windows microphone test. Exact-source CI,
production build, browser suites, native platform packages, Apple signing and
notarization, ARM package QA and public artifact audit remain required before
reporting the release complete. Heavy production compilation runs in CI to
preserve disk/memory on the owner's active machine.
