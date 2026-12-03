# Design review workspace

APP 058–059 extend the existing Design workspace, files, versions, comments and
sharing controls. PDF.js 6.5.438 is pinned and lazy-loaded when a PDF is opened.
Its worker, fonts, CMaps and WASM resources are hosted with the app. Renderer API
reference: https://mozilla.github.io/pdf.js/examples/.

## Viewer and markup

PDFs have a continuous scrolling view, thumbnails, page navigation, fit width /
fit page, zoom, rotation, text selection, full screen, explicit reload and
original-file download. Images use the same viewing and annotation controls.
Full screen includes the discussion panel; dialogs and menus portal into the
active full-screen element. Discussions can be hidden to give drawings more room.

PDF canvases mount near the viewport. Each page is limited to 14 million rendered
pixels; markup stays vector based. The 120-sheet integration fixture verifies
that fewer than 30 canvases are rendered simultaneously. A damaged PDF displays
an error and download/retry controls. A protected PDF requests its password.
A renewed signed URL does not replace loaded media and discard a pending note;
explicit reload obtains a fresh URL and restores the page being read.

Pins, rectangles, freehand pen, arrows, ellipses and highlights use normalized
coordinates relative to the original displayed page. View rotation is inverted
when recording coordinates and applied when rendering. Intrinsic PDF page
rotation remains part of the original page orientation. Markups have a colour
and line width. Pen samples are bounded and decimated for long gestures. Pointer
capture, primary pointer tracking and cancellation support mouse, touch and pen.

A gesture opens a labelled note dialog. `create_design_markup` validates
geometry, file/version ownership, current access, capabilities and audience,
then inserts the immutable annotation and its root comment in one transaction.
Undo/cancel discards the unsaved mark. Saved anchors remain immutable; discussions
can be resolved or reopened. Pin visibility reflects both annotation and thread
resolution. Original file bytes remain unchanged; Download retrieves the original.
Malformed legacy geometry is skipped, and SVG colour values are restricted to hex.

Existing internal/shared discussion rules apply. Selecting a comment opens the
correct file and PDF page. New marks do not publish or share a version.

## Revision feedback and comparison

Earlier feedback lists accessible root threads on earlier versions of the same
design. Designers record a fix against a later version. The feedback author or
project leadership can independently verify it or reopen it with a note. A user
cannot verify their own addressed event. Writes are permission checked and use
an optimistic event ID. Cross-design and older target versions are rejected.

`design_feedback_resolutions` links a source thread and exact source/target
versions. `design_feedback_events` is append-only. Composite tenancy FKs and
covering indexes enforce version/asset/project/workspace identity. RLS and checked
reads require visibility of the source discussion and both versions. Internal
notes and private working revisions do not become client-visible through feedback.
APP 060 explicitly requires the existing `comment.view` capability for every
feedback reader and `comment.create` for every feedback update. It adds no new
role grants or sharing permissions.

A verified fix carries its original version label into later reviews; marks are
never silently copied onto changed sheets. This feedback state does not replace
formal internal review or client design approval.

Compare versions opens two viewers with independent file, page, rotation and zoom
controls. Optional linked scrolling synchronizes relative positions. Only readable
versions/files are listed, including for external clients. Comparison is read-only;
this release provides visual comparison rather than automatic difference detection.

## Verification

- Local API: real PDF/image uploads, all markup types, immutable positions,
  atomic notes, invalid geometry/page anchors, internal/shared audiences,
  forbidden actors, independent verification/reopen, stale event rejection,
  cross-version privacy and retained original annotations.
- Chromium desktop and iPad viewport: thumbnail navigation, continuous scrolling,
  rotated/zoomed pin placement, image arrows, threaded notes, resolve/reopen,
  full screen, both comparison panes and linked scrolling, a 120-sheet set,
  damaged PDF recovery, reviewer verification and private-version isolation.
- Geometry unit tests cover rotation round trips, bounds, legacy malformed JSON
  and untrusted SVG paint values. The existing unit suite remains in place.
- Production build, bundle budget, isolated migration replay, migration manifest
  verification and hosted route guards are part of release validation.

Browser lifecycle tests use only local fixture accounts. Run
`tests/access/design-review-api.mjs` before
`tests/access/design-review-browser.mjs` to reset their shared fixture. No live
customer records or messages are used for integration tests.
