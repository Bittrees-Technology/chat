# Push integration status

Chat retains XMTP messaging and adds independently connected Governance/Research Push rooms. This implementation remains subject to source-room and live-device acceptance before consumer cutover.

`packages/transport/src/pushRegistry.ts` reads only the fixed public production registries, omits credentials, rejects redirects, and bounds response size and duration. A failed or unsupported registry rejects instead of returning an empty catalog. Consumers must preserve the previous catalog and show the failure. A successful empty registry is a distinct result.

Room identifiers retain the original Push chat ID inside a source-qualified `push:production:<source>:<chatId>` identifier. Existing XMTP IDs are unchanged. Duplicate IDs or keys and unsupported custom gate descriptors reject the catalog. Unassigned room configurations are not conversations.

Discovery is not admission. Built-in entries currently expose registry keys and no gate descriptor; a null descriptor must never mean public membership. Custom rules retain their source shape and must not be translated into Chat's illustrative organization gates. Joining, sending and moderation must use the original room's protocol authority.

The room adapter and UI now provide source selection, explicit wallet-bound connection, bounded history pages, periodic receive refresh, text sends and text replies, join/leave and bounded administrator actions. Participant lists provide explicit approved/pending filters and bounded pages; broader legacy content/identity acceptance remains incomplete. Do not remove legacy messenger access or enable launch forwarding based on this adapter. Live room-by-room and device acceptance remain required.

## Wallet session foundation

`PushRoomSession` binds one explicit enable action to one wallet address and provider. Callers must supply a live connection check and dispose the instance when its owner/provider or application scope changes. Provider account/chain/disconnect/session-delete events invalidate old facades, including disconnect/reconnect with the same account. Every SDK operation and signing/recovery request rechecks the actual account and chain before and after the request. Failed verification drops access. An already-dispatched SDK request cannot be cancelled; uncertain writes are never retried automatically.

The SDK is lazy-loaded in production mode. Recovered private keys stay internal to the SDK session; this app adds no browser key cache. Automatic SDK key upgrades are disabled. Legacy recovery is routed through a restricted provider wrapper for the selected wallet; arbitrary RPC requests and other account addresses are rejected. A checked-in pnpm patch makes the SDK construct its injected-wallet fallback lazily, so a supplied guarded provider works even without window.ethereum. The browser test covers both absent and unrelated injected wallets using synthetic V1 recovery. Original messenger/key recovery access must remain available. No cross-device/live recovery acceptance is claimed.

The session exposes guarded room operations, not SDK private keys or a general transaction signer. The Chat provider disposes and invalidates it when wallet/provider/organization/source bindings change. The Rooms list and Thread expose independent connection and membership states and route source-qualified IDs through the Push adapter. Preserve XMTP IDs and behavior throughout.

SDK 1.7.32 uses older dependency ranges. Targeted overrides pin its Axios to 0.34.0 and UUID to 11.1.1; the isolated browser suite exercises the real SDK initializer with an intercepted synthetic registry, original cryptography, UUID generation, signer compatibility and selected-provider V1 recovery. Requests outside the fixture are blocked. OpenPGP resolves to patched 5.11.3. Browser compatibility now uses explicit buffer, process, util, stream and events shims. The broad all-stdlib build plugin and its unused `crypto-browserify`/`elliptic` dependency chain are removed. Runtime regressions check both development and production bundling while preserving browser Web Crypto; the moderate-and-above audit remains enforced. These checks do not prove production protocol/device interoperability.

The SDK patch also removes its module-global decrypted room-secret cache. A real-crypto browser regression reproduced cross-wallet reuse before the patch and rejects the second wallet key after it. Each group-message read now obtains the encrypted secret and decrypts it with the supplied private key; public-key caches are unchanged. This can increase history-read latency and request count. Do not reintroduce a shared decrypted cache as a performance shortcut.


## Conversation boundaries and acceptance

History is loaded in pages of at most 30 records, bound to the original room. Linked CIDs determine order; malformed, cross-room, conflicting duplicate, cyclic or disconnected pages reject. Issued cursors share traversal metadata (CID positions and SHA-256 normalized page fingerprints), preventing cross-page repeats, cycles and rewrites without retaining earlier message bodies. At most 200 cursor tokens remain; traversal metadata grows with explicitly requested pages and is released with its last cursor or the session. An empty response to an existing continuation reference is a failure, not successful end-of-history. EOA, chain-qualified smart-wallet and NFT identifiers (including ownership epochs) are preserved; unsupported or conflicting sender identities reject a page; unsupported content and undecryptable messages remain visible placeholders. Do not claim complete legacy-history parity.

Every room action refreshes protocol membership/permissions; private reads require membership. Late reads are discarded after known membership changes, and pending membership grants no posting or repeated join action. Writes never retry automatically. A resolved SDK request does not mean delivered/read. Public plaintext signatures are not independently verified here. XMTP receipt preferences and illustrative room policies do not apply to Push rooms. Push reactions use the native contract described below.

`pnpm e2e:push-ui` builds the real application with an SDK alias supplied only by its isolated test configuration. Synthetic wallets and intercepted registries cover connection, text sending, pending membership, denied writes/admin changes, account/chain/source transitions, uncertain send outcomes and malformed history. Every external HTTPS request outside the fixture is aborted. This complements `pnpm e2e:push-runtime`, which exercises the actual SDK and crypto; neither substitutes for approved live-room/device acceptance. No real messages or production memberships are changed by these suites.


Member lists request at most 20 rows from the original room and expose only normalized protocol identities and roles. They do not copy SDK userInfo, profile fields or encrypted keys. Private-room lists require membership; pending lists require current administrator status. List results recheck the same access snapshot after returning, and the UI clears list data on closure, scope changes or changed access. A full page offers another page rather than inventing a total member count. Supported NFT and smart-wallet identifiers remain distinct from regular wallet addresses. Unknown identity/role formats still reject the page; the manual membership action currently accepts EVM wallet addresses only. Original source messenger access must remain available for unsupported actions/content and live acceptance.


The identity parser follows the pinned SDK's `scw:eip155:chain:address` and `nft:eip155:chain:contract:token[:epoch]` formats with stricter numeric/size validation. NFT base CAIP and epoch-bearing DID forms may refer to the same historical identity; two different epochs cannot be conflated. Smart-wallet chains remain distinct. Thread renders these source identities explicitly and does not resolve them as ENS wallet addresses or label their messages as sent by the currently connected EOA. Parsing is not signature or ownership verification. Synthetic browser cases also cover organization changes, same-account disconnect/reconnect and provider replacement; live contract-wallet/NFT-account onboarding remains unverified.

Native transport initialization and event refreshes cannot clear or refresh an independently selected Push room. Removing a catalog entry clears its selected history before a later reappearance; any action that discovers loss of private read access masks cached messages immediately and then discards that page. Regression tests reproduce these cases against the controller and the rendered application.

Room-session operations have deadlines: initial wallet/key recovery120 seconds, cached-session verification10 seconds, and each guarded room method30 seconds including provider checks. Timeout invalidates the session generation and requires explicit re-enabling; late results cannot restore that session or replace a newer one. No automatic write retry is made. These deadlines release the UI; they do not cancel SDK network requests or prove that a previously dispatched write failed.

## Incoming media

Existing room history accepts `Image`, `File`, `Audio` and `Video` inline base64 data URIs up to 1,000,000 decoded bytes each. Files support both direct data URIs and Push's JSON `{content, name?}` form; declared size is never trusted. Canonical base64, MIME syntax, decoded byte size and safe download names are checked. Aggregate encoded media is capped at 8 MiB per history page; an excessive page fails without replacing already loaded history. A malformed, oversized or undecryptable item remains an explicit placeholder. Original CIDs, linked history and source membership checks are unchanged. File bytes and external destinations participate in existing duplicate/page-change checks.

Files remain available as explicit `application/octet-stream` downloads. Bounded click-to-open PNG/JPEG previews are described below. Chat does not execute HTML/SVG, auto-play audio/video or fetch attachment URLs. `MediaEmbed`/`GIF` HTTPS destinations without credentials are shown as external links with no referrer or opener; they create no tracking requests until opened. Named single/multiple-file sending with an optional caption is described below; broader media previews and composite composition and physical-device/live-room acceptance remain open. Older messenger access remains available.

Source contracts: https://comms.push.org/docs/chat/message-types/image/ , https://comms.push.org/docs/chat/message-types/file/ , https://comms.push.org/docs/chat/message-types/media-embed/ and pinned `@pushprotocol/restapi` message types/validators. The source file example is illustrative; malformed JSON is not repaired or interpreted heuristically.

## Replies and combined messages

Incoming `Reply` and `Composite` envelopes use the pinned SDK's stored `messageType`/`messageObj` structure (which differs from its public send-input structure). A reply retains its original CID reference and shows an excerpt only when that parent is already loaded in the same room. An absent parent is explicitly unavailable on this page; references never trigger automatic fetching, navigation or execution. Self/URL/malformed references, unknown fields and nested envelopes remain unsupported placeholders.

A composite preserves up to eight simple parts in order: text, inline Image/File/Audio/Video downloads and external MediaEmbed links. Per-part text/file limits and the existing aggregate text/media page limits still apply. Combined bytes, order and reply references participate in duplicate and page-change detection. No content is taken from untrusted quoted-parent fields. Decryption failures reveal no structured parts. Broader media composition and production room/device acceptance remain unfinished; the composer below supports up to six files with an optional caption.

Contract evidence: pinned SDK `chat/send.js` reply/composite normalization and `validations/messageObject.js`; tests validate representative stored envelopes with that actual SDK validator before exercising Chat's reader.


## Sending replies

A posting member can select Reply on a loaded message, review a bounded plain-text excerpt, cancel or send a text reply. The selection retains its excerpt across history pages and refreshes, is scoped to the wallet/mode/room, and is cleared on a room/account/connection or posting-access change. A failed send retains the body; if the same permitted session remains active, its reply selection is also retained. Changing the reply while a previous send is pending cannot be undone by that send completing. Room/account changes hide the old draft and error immediately.

Before sending, the adapter validates the reference and fetches exactly one original message through the selected room. It verifies the returned CID and all recipient room fields using the history reader, then refreshes posting permissions again. Stale session, changed known authority, removed room, missing/foreign/malformed original and excess results prevent dispatch. The public SDK input is `{type:'Reply',content:{type:'Text',content:body},reference:originalCid}`; the room ID and protocol reference remain unchanged. Replying never copies the original body into the outgoing payload, downgrades to plain text, retries automatically, or claims delivery/read from an SDK acknowledgement. Like existing text sends, a network action already dispatched may complete even if the wallet disconnects.

The composer also supports a single-file reply as described below; broader composite composition and approved real-room/device acceptance remain open. SDK contract: https://www.npmjs.com/package/@pushprotocol/restapi and pinned `chat/send.js` normalization.

## Sending files and captions

A current posting member can choose up to six local files, each up to 1,000,000 bytes, including empty files. Files can be selected together or added to the existing list; each sanitized filename and decoded size is shown with its own removal control. Matching filenames remain separate selected files. An optional caption uses the existing text limit. A file alone is a native Push `File`; multiple files or a caption with files are one ordered `Composite`, with optional Text followed by Files in selection order. Six maximum-size files fit within the existing 8 MiB encoded-media history budget; the largest supported message is tested through the actual SDK validator and history reader. An isolated browser test also encrypts, signs/verifies and decrypts the maximum batch with the installed SDK crypto primitives before checking every recovered file; synthetic keys and bytes stay local. The file's JSON content preserves `{name,content}` and a canonical base64 data URI. The SDK message type checks the outgoing shape; the same bounded reader handles the resulting history. Images, audio, video and other files are sent as named files; broader media previews and files above the per-file limit remain unfinished.

Local preparation checks the whole batch count and every size before reading, then checks each returned byte count. Reading is sequential and commits the new selection only after every file succeeds. A rejected count/size or later read failure retains the previous selection without a partial addition. Both transport and UI reject too many files; malformed/sparse arrays and ambiguous singular/plural options fail before authority/network access. It never renders or interprets the file; absent/unsupported MIME strings become `application/octet-stream`. Delayed reads cannot attach into a new wallet/room/source or regain posting access. The adapter snapshots and revalidates canonical base64, actual byte size, safe filename and MIME before any asynchronous authority check. Current posting membership and the original guarded session still control dispatch. A rejected send keeps all files and the caption while that permitted session remains active; uncertain sends are never retried automatically. Losing room/wallet/posting access clears the entire local file selection. One combined message causes one SDK write, never separate partial sends. Files remain in memory only and are not added to settings, recovery or analytics.

Replies support either text or one file. Select a message and file in either order; a file reply retains its original CID and uses the same fresh original-message lookup, recipient binding and permission checks as a text reply. The pinned protocol does not support a captioned file or a Composite inside a reply. The UI explains conflicts and retains the reply, caption and selected files until the user clears the caption, removes extra files or cancels the reply. Both form submission and dispatch reject unsupported combinations; no content or reply reference is silently dropped. Broader action parity and approved production room/device acceptance remain open. Synthetic browser tests capture the SDK-boundary payload and download its simulated stored-history copy with exact byte equality; they do not establish real Push-network delivery.


File-heavy history starts at the existing 30-record limit and retries only a recognized aggregate text/media-budget failure with a smaller read limit. It never slices a returned page locally, skips a record, retries a send, or treats malformed history as a size issue. Original references, linked pagination, page fingerprints and access/session checks remain enforced. At most five decreasing requests are possible; one over-budget composite stops with an explicit error. This makes pages containing many individually supported files readable without increasing the 8 MiB encoded-media page budget. SDK responses that exceed the requested record count reject.


## Explicit local image previews

A user can open one still PNG or JPEG preview at a time in the visible conversation. Opening a preview does not fetch an external URL. Input is bounded by the existing 1 MB file cap and canonical base64; declared MIME must match validated format structure. Dimensions must be positive, at most4096 on either side and at most4,000,000pixels. PNG framing, chunk CRCs, critical ordering, palette/transparency constraints and dimensions are checked; animation and unknown critical chunks reject. PNG preview copies retain only IHDR/PLTE/tRNS/IDAT/IEND, omitting ancillary metadata such as compressed profiles/text. Original downloads remain byte-for-byte unchanged; preview colors or metadata-dependent presentation may differ.

JPEG marker framing includes escaped bytes and restart markers inside scans. Only one 8-bit baseline/extended-sequential/progressive frame is allowed; deferred dimensions, multiple frames, unsupported markers, excessive scans and trailing data reject. This preflight is not an entropy/pixel decoder: browser decode failures produce a visible error and release the object URL. GIF/WebP/APNG/SVG and other formats remain download-only. The native image CSP already allows blob URLs; it was not broadened.

Object URLs are released on hide, replacement, decode failure and unmount. Wallet/source/membership scope resets previews; changed file bytes require a new click. At most one decoded preview is active per conversation. Private images and original filenames use the same room/history access boundary, are not uploaded elsewhere, and are not added to recovery data. Tests cover structure/dimension failures, deterministic malformed PNG mutations, actual browser PNG/JPEG decode, one-preview ownership, explicit consent for changed bytes, scope teardown, unsupported active formats, decode errors and original download integrity.

Format references: https://www.w3.org/TR/png-3/ and https://www.w3.org/Graphics/JPEG/itu-t81.pdf . Live production-room/device acceptance and additional media formats remain open.


## Native reactions and history snapshots

Posting members can add the nine reactions accepted by the pinned Push SDK (👍 👎 ❤️ 👏 😂 😢 😡 😲 🔥). The adapter resolves exactly one original message by CID through the selected room, validates the recipient/reference, rejects reaction-to-reaction writes, refreshes posting authority again and uses native `Reaction` content/reference. It never falls back to text or retries a write. The UI prevents overlapping clicks for the same message and waits for history before displaying a count. An uncertain result asks the user to refresh latest messages before retrying. The pinned validator has no removal value; Chat does not invent a toggle/delete protocol.

Incoming reaction envelopes require exactly content/reference, an accepted emoji and a non-self bounded CID. Decryption failures and malformed records remain explicit unsupported items. Original event IDs and links remain in history/fingerprints. Counts deduplicate each sender/emoji using validated canonical identities, including preserved legacy identities. They are derived from newer linked pages plus the events after the original on the current page, never from timestamps or an unverified quoted message. A reaction-only page remains navigable and shows activity rows when its originals are outside the page. No referenced-message fetch is initiated by an incoming reaction.

A traversal starts at latest history and retains bounded reaction events from its newer pages. Older-page counts describe that snapshot; return to latest to include subsequently posted events. Stable revisits do not accumulate duplicates, and a rewritten reaction invalidates the page fingerprint. A traversal stops explicitly at 6,000 reaction events rather than truncating counts. Retained cursor paths share the same aggregate 6,000-event budget and the existing 200-cursor limit; older cursors may expire. The cache contains no message bodies or keys and is released with its cursors. Membership/visibility changes, rejected room details, registry removal and session disposal discard affected cached history.

Tests exercise native envelopes, original-room and fresh-authority checks, malformed/foreign references, deduplication across pages, linked ordering, unchanged revisits, bounded caches, uncertain sends and source/wallet/permission changes. Browser tests cover native send/readback, missing-parent activity, snapshot counts, disabled already-added choices and narrow-screen layout. Public plaintext signature and delivery limitations are unchanged. Existing production-room and physical-device acceptance remain required.

References: [Push reaction message contract](https://comms.push.org/docs/chat/message-types/reaction/), pinned `@pushprotocol/restapi@1.7.32` `validations/messageObject.js` and `types/messageTypes.js`, and [Push UI reaction aggregation](https://github.com/push-protocol/push-sdk/blob/main/packages/uiweb/src/lib/components/chat/ChatViewBubble/reactions/Reactions.tsx). The pinned validator, rather than the documentation’s empty-content example, defines the supported outgoing values.

### Wallet address casing and existing membership

Pass an EIP-55 checksummed account to the Push SDK. Its production group member
status endpoint can distinguish the checksum and lowercase spellings of the same
Ethereum address, returning existing admin membership only for the former. Keep
case-insensitive ownership checks against the live wallet provider; casing must
not loosen account-change guards or trigger group creation/join as a workaround.

Membership and entry permission remain separate: an existing member may have
`chat: true` while the custom entry rule returns `entry: false`. Do not bypass
that rule for new members. Verify admission independently with the original
Governance authority before accepting the new-member rollout.

### Push v2 history references

History, linked pagination, replies and reactions preserve both legacy alphanumeric
CID tokens and the observed production `v2:` plus 64 lowercase hex message IDs.
The same validator applies to incoming and outgoing references. Unsupported
versions, malformed hashes, whitespace and URL/path-shaped references are rejected.
Accepting this wire format does not bypass recipient matching, cursor continuity,
parent lookup, decryption handling or live membership/posting authority.

The member roster also accepts the production lowercase `admin`/`member` values
as exact equivalents of legacy `ADMIN`/`MEMBER`. It omits `userInfo` and rejects
unknown role values. Reading a roster never grants authority; moderation continues
to require the current wallet’s separate live participant status.
