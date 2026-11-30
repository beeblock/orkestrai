# Signed 0.57.0 artifact recovery

The app source remains `1abf21734badf59b8d30af01798617e85f60bef4`, annotated
tag `v0.57.0`. The local ad-hoc installation, owner data preservation, main CI,
410 browser tests plus four interaction checks, website and all four official
platform builds passed.

Release Desktop run `46444176180` could not acquire a hosted macOS ARM runner
twice. Both attempts ended after about 15 minutes with zero executed steps,
an empty runner identity and the explicit annotation “The job was not acquired
by Runner of type hosted even after multiple attempts”. All four installer
artifacts remain uploaded, signed/notarized where applicable and unchanged.

Add a manual recovery workflow using the supported `macos-26` ARM image for
the identical native voice/startup commands. This is release infrastructure;
it does not change app behavior, the installed app, package versions, release
notes or the existing tag. Runtime checks and publication scripts are checked
out from the original app commit, not the newer recovery workflow revision.

Recovery fails closed unless exact-source CI and all platform builds passed,
the original native job never executed, and its annotation proves hosted-runner
acquisition failure. Reject changed/forked source, stale or ambiguous evidence,
expired/missing artifacts, unverified digests and public releases. Pin download
IDs after validation, keep digest errors fatal and check the annotated tag again
before publishing. The native gate stays mandatory; no continue-on-error or
test bypass is introduced. The original manifest/hash validation and immutable
draft publication commands are preserved verbatim.

Focused tests cover input boundaries, source/CI mismatch, unapproved platforms,
real native failures, unrelated cancellations, artifact integrity and publication
immutability. Workflow contract coverage compares the native execution and
publisher commands directly with Release Desktop. An actual read-only check
against run `46444176180` accepts its capacity-only evidence. Publication still
requires the recovery run's ARM test and publisher to finish successfully.
