# Thankful For  You Requirements

## Project Objective

Create a website that helps lay out custom badge reel designs for Etsy orders.

The app name should be `Thankful For  You` in browser chrome and operator-facing app identity surfaces.

The business sells custom badge reels. Each face plate is made from two layers of 1/8 inch acrylic cut by laser and solvent-welded together. The completed face plate is then solvent-welded to a badge reel.

## App-wide Operation Feedback

These requirements apply to every new feature, across all workspaces, without a separate request for each implementation.

- User-initiated API requests and other operations that keep the operator waiting must immediately show a working dialog naming the operation, with an activity indicator or real progress when available. Prevent duplicate submissions while work is pending; do not invent percentage progress.
- On success, close the working dialog and make the completed result apparent. On failure, clear the working state and show a dismissible, keyboard-accessible error dialog with a clear, sanitized cause and actionable next step. Console-only errors are insufficient.
- Error messages must use red text in dialogs and inline validation, with wording that identifies the error independently of color. Informational and working states must remain visually distinct from errors.
- Failed operations must preserve unsaved user work. Retain relevant inline error context after the dialog is dismissed, and restore focus appropriately so the operator can recover.
- Verify pending, success, and failure behavior when completing an affected feature, including duplicate-action prevention, dialog dismissal, focus handling, and cleanup of the busy state.

## Primary Problem

- The selected-design top entry row must include an editable multiline `Notes` field immediately to the right of `Design Text`, adding no vertical space at the intended desktop layout.
- Custom notes belong to the corresponding design and follow its normal draft, Save, Cancel, switching, and reload lifecycle. Existing designs default to blank notes.
- Every design SVG export and copy path, including Orders workspace copy and batch actions, must append nonblank custom note lines after all generated notes (such as `Text Color: Black`) in the existing first notes column. Preserve generated notes, item selection, export order, quantities, and multiline rendering; blank notes add no lines.
- Render note font size in the SVG's millimetre-based viewBox units so adjacent note lines remain separate. Backing-color labels must render at 9 mm in both clipboard formats and downloaded SVGs: use `font-size="9.000"` in the millimetre-based viewBox, since a physical `mm` suffix multiplies the rendered size again. Keep color-label placement, content, quantity counts, other label types, and geometry unchanged.

The software must lay out customer-provided text in a selected font so the laser-cut acrylic uses as few separate pieces as possible.

Blank or whitespace-only text lines must be ignored and must not affect design geometry, line controls, fitting, analysis, or export.

The ideal result is that neighboring letters overlap slightly enough to form a single connected acrylic piece, while still preserving legibility and the intended font style.

## Product Stage

The project is now moving from proof of concept into an initial production phase.

The proof-of-concept work established the baseline approach: load real font outlines, overlap neighboring glyphs, evaluate connectedness, preview the resulting acrylic layers, and export vector geometry for laser cutting.

The current goal is to turn that geometry pipeline into a dependable production tool for day-to-day Etsy order work. Production implementation should continue to keep geometry behavior correct and testable while adding the workflow and UI needed for real order throughput.

The initial production rollout starts with the modified Candlepin production font and a default bridge target of 0.5 mm between neighboring acrylic letter pieces. That target should remain adjustable.

The current browser-rendered preview confirms that the modified Candlepin font can be loaded and visually overlapped. However, browser text bounds are only an approximation. Some glyph pairs may appear close by bounding box while still failing to visibly touch. The production geometry pipeline must evaluate neighboring glyphs from actual font outlines rather than rough browser text bounds. A faster browser-rendered path may still be used for live preview only when it remains visually trustworthy and does not replace outline-based geometry checks or export.

## Product Context

- Users are preparing custom badge reel orders from Etsy.
- The designs commonly include short names, titles, credentials, or phrases.
- A production session may include several Etsy orders, each with unique customer text that must be laid out, adjusted, saved, and then revisited or exported later.
- Example layouts may include a raised white text layer over a colored backing silhouette.
- Reference example 1 uses the Candlepin font.
- The Candlepin font has been modified by the business to fix issues encountered when cutting it on the laser.
- Reference example 2 uses two fonts: the top name text uses Skywalk, and the lower credential text uses Somekind.
- Skywalk has also been modified by the business to fix laser-cutting issues.
- The three primary production fonts are modified Candlepin, modified Skywalk, and Somekind.
- Etsy imports must distinguish customer font-selection dropdowns from design text even when Etsy reports both as personalization variations with `property_id: 54`.
- An Etsy personalization variation should be treated as a customer font selection only when it is a non-file dropdown response with a non-null `value_id` and its formatted question name contains the standalone word `font`, case-insensitively.
- Recognized Etsy customer font selections must be excluded from design text, preserved in imported source metadata using the same per-line `customerFontSelections` shape as Amazon imports, and applied to the corresponding persisted design line using the active workspace font registry.
- A general Etsy customer font choice applies to every nonblank imported text line. Explicitly numbered font choices apply only to their specified lines and override a general choice regardless of dropdown order. Preserve numbered selections for lines not yet present.
- Some Etsy listings offer the font as a regular listing option (for example `property_id: 514` named `Font`) instead of a personalization question. A non-personalization listing option whose name contains the standalone word `font` and has a non-empty, non-file value is also a customer font selection, following the same general/numbered line rules. Options whose name also contains `color`/`colour` (such as `Font Color`) are not font selections.
- Unknown Etsy customer font names must remain visible in imported source metadata for operator review without overriding the preset font.
- Marketplace font aliases must be manageable as workspace-wide, marketplace-neutral mappings from an imported customer font name to a stable existing workspace font id.
- Each imported customer-font row on the selected-order design screen must show the marketplace name followed by its current resolution in parentheses, such as `Lemonade (Crushed Lemonade)` or `Lemonade (Unmapped)`.
- An unmapped imported font row must provide a quick `Map font` action, and a mapped row must provide an edit action, opening a dialog that identifies the marketplace name and allows the operator to search and select an active workspace font with a preview.
- Creating or reassigning an alias from an active design line must atomically persist the workspace alias and immediately apply and persist the selected font on that active line. It must not silently rewrite other saved designs.
- Reassigning an alias that already targets another font must require an explicit warning naming the current and replacement fonts.
- Workspace font aliases must reference stable `fonts.id` values so font display-name changes do not break mappings, and imported source metadata must continue preserving the original marketplace font value.
- Font alias resolution must be shared by Etsy and Amazon imports. Archived alias targets may remain visible for explanation but must not be applied to new imports, and mapping choices must include active workspace fonts only.
- Etsy personalization dropdowns that are not font-selection questions must remain eligible design text, and free-text responses must not be classified as font selections merely because their question name contains `font`.
- Customer choices that order import reads into no field (for example `Badge Shape: Rectangle`, an unknown badge reel type, or an uploaded file) must be listed as `name: value` under "Other options" below the recognized fields: on the Orders page item card, the acrylic design page and the 3D printed batch page. Nothing is shown when every choice is recognized. For Etsy the server derives the list from the import diagnostics (or `source_json.variations`), and only these names and values go to the browser, not the diagnostics record. Amazon imports store the list as `source_json.unmatchedOptions`, because ordinary order queries must not read `amazon_customization_json`; batch saves must keep it. Amazon orders imported before this have no list.
- Successful Etsy imports must persist a private, server-side audit record of sanitized variation metadata, classification reasons, font-to-line pairing, and post-enrichment font-resolution outcomes. This record must use a dedicated diagnostic field rather than `source_json` and must not appear in browser responses, telemetry, or ordinary application logs.
- Every discovered Etsy transaction import attempt must also append one server-only, append-only audit row correlated by an import-run UUID. The row must retain the complete receipt, transaction, listing, image, normalized-item, persistence-decision, and failure payloads available at the attempt stage; it must never be exposed through browser APIs or ordinary logs. Failure to write this audit row must be logged only with safe run/receipt/transaction identifiers and must not change the import outcome. Trusted operators need a read-only exact-order admin query for these rows in local and production environments.
- Numbered Etsy font selections must be preserved by their explicit line number even when the corresponding design text line does not yet exist, then applied automatically if that line is later added. Etsy font values may resolve through internal aliases for workspace font names; `Super Boy` must resolve to `Super Boys`. Repeated spaces in personalization text must not be treated as line separators.
- The text layer should be manufacturable from acrylic, ideally as one connected piece per text layer.
- When text letters overlap, the overlap should be welded or unioned into one face-layer shape so internal seam lines are removed.
- The backing layer follows the overall silhouette of the design and gives the text support and contrast.
- The backing layer has a rounded offset border around the text silhouette.
- The backing border should default to 3.1 mm.
- The backing border slider should move in 0.1 mm increments.
- The backing border control should allow values down to 0 mm.
- The backing border value is a physical millimeter offset around the final fitted text geometry; automatic text fitting must not shrink the requested backing border on longer text.
- The saved backing border must follow the letter contours at the requested offset everywhere, including concave pockets between letters or between touching lines; no point on the backing edge may sit farther than the backing border distance (plus a small trace tolerance) from the face geometry. Straight-line shortcuts across those pockets are defects.
- Notch fill (temporary, added 2026-11-17): where the backing offsets of neighboring glyphs barely meet, they leave a deep, narrow V notch in the backing edge (for example between `MR.` and `HIGH`). When a design's `Notch fill` setting is on, the analyzed backing fills those notches: it applies a 3 mm morphological closing (grow by backing + 3 mm, shrink by 3 mm) and keeps only the added regions that reach at least 3 mm deep behind the new edge. Ordinary inside corners and concave pockets are not filleted and keep the plain offset exactly; only filled notches are exempt from the backing-distance rule above.
- `Notch fill` is a per-design checkbox in the `Global Settings` card, directly below `Backing Border`. It defaults on (checked), is saved with the design (`designs.notch_fill`), is included in copy/paste of layout controls, and is not part of presets. It is only included in the design settings signature when turned off, so designs saved before the option existed keep their signatures and their previously analyzed backing until they are re-analyzed.
- Notch fill runs only in the server-side vector backing analysis; the instant local raster preview is unchanged. The operator sees the filled backing after the design is analyzed (on Save).
- The `Notch fill` checkbox is a temporary safety switch. Plan to remove the checkbox after about two weeks of production use (around 2026-12-01) and keep notch fill always on if no problems are found.
- The backing layer should be a solid acrylic silhouette. Enclosed holes created by font counters or tiny gaps in the backing border should be removed from the backing plate. Holes authored in backing-layer fixed artwork are the exception and stay open.
- Multi-line layouts may intentionally overlap or touch between lines to help unify the design.
- Different lines in the same badge reel design may use different fonts.

## Materials And Manufacturing

- Acrylic thickness: 1/8 inch per layer.
- Process: laser cut acrylic, then solvent-weld layers together.
- Face plate: two acrylic layers welded together.
- Final assembly: face plate welded to a badge reel.
- Manufacturing constraint: small disconnected text pieces are undesirable because they require more cutting, handling, alignment, and welding.

## Current Production Requirements

- Production Batch SVG exports must prepend an `Important Notes` column before the mirrored design, design, mirrored backing, and color columns. Each exported instance must show `Text Color: <text color>` whenever its resolved text color is not `White` (listing `Text Color` first, otherwise `Black` when its color contains the word `white` case-insensitively, otherwise `White`), and `NOT WELDED` when its design is not welded. Applicable notes must appear on separate lines; when no note rule applies, the notes cell remains blank.
- When an order item's imported product/listing title contains `Keychain` (case-insensitive substring matching), its SVG export notes column must include only the exact word `Keychain` for this rule, on its own line alongside any other applicable notes. The product title itself must not be added to the notes; the export payload should carry only a boolean indicator for this rule. Apply the rule to single-design and batch export/copy output and every quantity copy of the matching item, and leave other items in the same order unaffected unless their own titles match. Missing titles must not add the note.
- Saved design analysis must identify characters that the selected font cannot render distinctly, including accented characters that silently reuse their unaccented base glyph. The Production Batch editor and order row must show a non-blocking manual-correction warning naming the font, character, and line. Export must remain available, and the batch SVG `Important Notes` column must include a `CHECK FONT` note so the operator can correct the character in LightBurn.

- Each workspace font's browser `family_name` must be derived solely from the UTF-8 hex encoding of its immutable `fonts.id` as `WorkspaceFont_<utf8-hex-id>`. Display-name changes must not change that identity, and active and archived fonts must remain independently loadable even when legacy family names collide.

- Empty-search Orders pagination must remain page-bounded as history grows for every lifecycle and active-batch filter, including sparse `Complete`, `Skipped`, `In Batch`, and `Not in Batch` result sets. The database may maintain a transactionally refreshed, compact order-group search projection solely to meet this requirement. The projection must not expose raw customization diagnostics, design lines, cached geometry, or prior builds, and full design details must continue to come from the bounded detail route.

- Authenticated app requests must silently recover from an expired Supabase access token by refreshing the session and retrying the failed request once. Operators should only be returned to sign-in when the session cannot be refreshed or the retried request is still unauthorized.
- Authentication expiry must not leave an operation progress dialog spinning indefinitely. Every action must settle its dialog into either a completion state or a dismissible error state.

- Amazon imports must preserve each customer's per-line font selection from Seller Central clipboard customizations and Amazon Custom/ShipStation data.
- Etsy and Amazon imports must persist the marketplace order-placement timestamp on each order item. Etsy uses the receipt creation timestamp; Amazon uses ShipStation's marketplace payment date. Existing and manually created order items may have no order date.
- Grouped order summaries and details must expose the order date, using the earliest valid item order date when a grouped order contains differing values.
- Etsy and Amazon imports that include a font selection for a specific text line must use a recognized workspace font selection to override that line's preset-provided `fontId`. The preset must be applied first, and the import must preserve every other preset-provided line and design setting. Missing or unrecognized font selections must leave the preset font unchanged; the original non-empty imported font value should remain available for operator review.
- The same customer-font override applies whenever a preset is applied to an imported order, not only at import or listing-mapped preset sync. Manually choosing or reloading a preset in the Production Batch editor (for example, for an order whose listing has no preset mapping) must rebuild the lines from the preset and then re-apply each recognized customer font selection to its text line. Fixed preset items are not affected.
- When an imported design initially has one text line and the operator splits it into additional lines, each new line without its own imported font selection or a preset font explicitly targeting that line must inherit line 1's effective font. Matching preset line rules and listing-specific line overrides count as explicit targets; general preset line defaults do not, except that a line-default font that differs from the preset's own line 1 font also counts as an explicit target for lines after line 1, because the preset editor saves its "Remaining lines" font into line defaults. An explicit but unrecognized imported font selection must continue to leave that line's preset font unchanged rather than inheriting line 1.
- Amazon imports must include each parsed per-line font selection in ShipStation Notes to Buyer using the corresponding text label, such as `Name Font: Skywalk` and `Title Font: Somekind`, with each font line immediately following its corresponding customer text line.
- Amazon imports must persist otherwise-valid order items into the app even when the corresponding ShipStation Notes to Buyer or processed-tag update cannot be completed. After transactional persistence succeeds, ShipStation authentication, configuration, `401`, and `403` errors from either synchronization action are non-blocking per-shipment warnings and must not prevent later shipments from importing; cancellation and import lease/state failures remain global aborts.
- For Amazon version 3 customization documents, each text area's non-empty `fontFamily` is the authoritative customer font selection for that corresponding imported text line; separate labeled fields such as `Name Font` and `Title Font` remain the fallback when an area-level font is unavailable.
- Amazon imports from a ShipStation `CustomizationURL` must retain the complete parsed customization JSON in a dedicated server-side diagnostic field on the order item, including when an existing order item is re-imported. The latest successfully imported document may replace the previously retained document without replacing the saved design.
- Raw Amazon customization JSON must not be copied into normalized `source_json`, ordinary browser-facing order or production-batch responses, ShipStation notes, application logs, or client telemetry. Trusted server/database diagnostics must request the raw field explicitly.
- For Amazon orders assigned a preset by ASIN, the preset must establish every line setting first; a recognized customer font selection must override only that line's `fontId`, and only when it differs from the preset font. All other preset settings must remain unchanged.
- Recognized Amazon customer font selections must persist into the saved design and appear as the effective font in the Production Batch design editor, preview, analysis, and export.
- The Production Batch order metadata section must display each non-empty imported customer font selection beneath the `Quantity` field, as a wrapping row of compact tags with a font-mapping button each, using `Line 1 Font: Skywalk`, `Line 2 Font: Somekind`, and the corresponding line number and customer-facing font name. Unknown font names must remain visible for review without overriding the preset font.

- Loading the app, importing or pasting orders, adding order items to a production batch, and completing a production batch must show a modal progress dialog immediately. The same dialog must transition to a completion summary with operation-relevant counts when the work finishes.
- If pasted clipboard data is invalid or cannot be imported, the progress dialog must stop spinning and transition to a dismissible, plain-language error state without import summary counts.
- Unrecognized clipboard contents must tell the operator to copy the orders again and retry rather than exposing a parser error.
- Blocked clipboard permission must tell the operator to allow clipboard access for the site and retry rather than exposing the browser's raw clipboard API error.
- If the browser blocks clipboard reads without showing a permission prompt, the error dialog must provide a focused manual-paste field that can import the pasted order data through the same workflow.

- The canonical production app URL is `https://app.thankfulforyou.net`.
- Production OAuth callbacks and other absolute application URLs must use the canonical production hostname rather than a Vercel deployment hostname.

- Accept text input for a badge reel design.
- The selected-order editor must allow operators to enter or edit `Color` and numeric-only `Quantity` for both manually added designs and imported Etsy designs by using small square per-field pencil actions placed after each existing read-only metadata field; each field must show its own compact save and cancel actions while editing, hide cancel outside edit mode, and keep save disabled until that field has changes.
- Ordinary text, layout, draft, and production-batch saves must preserve the stored order color, including when client snapshots contain blank or stale colors. Only an explicit color edit followed by Save may change the color. Deliberately deleting the color text and pressing Save clears it; untouched blank inputs must preserve the stored color. No separate Clear color button is shown. Edit intent is scoped to the selected item and discarded on Cancel or navigation, never persisted in snapshots or ordinary saves. Explicit changes must remain scoped to the selected item, with working/error feedback and revision-conflict protection.
- Edited design `Color` and `Quantity` values must persist with the order item and feed batch color counts, design export labels, and saved production-batch data.
- Support choosing or loading a font.
- Support the three primary production fonts early: modified Candlepin, modified Skywalk, and Somekind.
- Render text as actual font outlines, not just browser text.
- Allow text to be arranged in one or more lines.
- Treat the number of editable text lines as fully dynamic and derive it directly from the number of lines entered by the user.
- Add a `Presets` dropdown directly below the `Order Text` field.
- The `Preset` control card in the selected-order editor must expose its secondary actions from an ellipses menu in the card header rather than showing them as always-visible buttons.
- The `Presets` dropdown must offer these production presets: `All Candlepin`, `Candlepin, Skywalk`, `Skywalk, Somekind`, and `Skywalk, Candlepin`.
- The app should add a top-level left navigation bar. Since the 3D printed product (December 13, 2026) it reads: `Dashboard`, `Orders`, `Listings` (under `Orders` since December 28, 2026), `Alerts` (see Amazon Alerts) and `To-Do` (see To-Do List); an `Acrylic` section with `Acrylic Batch`, `Presets`, `Fonts`, `Size Guides` and `Fixed Designs`; a `3D Printed` section with `3D Printed Batch`; and an `Amazon Ads` section (operator, December 28, 2026) with `Ads dashboard`, `Campaigns`, `Search terms`, `Sales by listing`, `Search positions`, and `Ad changes` (see Amazon Ads). The earlier `Tools` section is gone. Section headings hide when the bar is collapsed on desktop (a divider line remains).
- `Acrylic Batch` and `3D Printed Batch` in the navigation show the number of units (item quantities added up) in their batch, in the style of the `To-Do` number (operator, December 30, 2026). An empty batch shows no number, and a number over 99 shows in full. The numbers follow changes in this browser at once. The app also counts again after a forced orders reload, and when a page is opened or the browser tab comes back to the front, at most every few minutes.
- On mobile and narrow screens (`≤ 820px`), the navigation replaces the multi-row top grid with a compact sticky top bar showing a menu toggle button (`#mobileNavToggleButton`) and the active workspace title (`#mobileNavCurrentLabel`), opening a grouped slide-out navigation drawer (`#workspaceNav`) with backdrop dismissal, Escape-to-close with focus restoration, visible section headings and full labels (even if desktop nav collapse is saved), and automatic dismissal when selecting a workspace (added December 17, 2026).
- Each top-level left navigation item and the logout action should use a compact, semantically recognizable icon that represents the destination or action, including a standard door/arrow-style logout icon.
- The app should open the `Orders` workspace by default on initial page load.
- On screens wider than 820 px, a long page scrolls inside its own area. The whole page never scrolls, so the left navigation bar stays in place (operator, December 26, 2026). If the window is too short for the whole menu, the menu scrolls by itself.
- The left navigation bar should be collapsible between an expanded icon-plus-label state and a collapsed icon-only state.
- The left navigation bar should remember its expanded or collapsed state across browser refreshes.
- Top-level workspaces must have meaningful bookmarkable URLs: `/orders`, `/production-batch`, `/presets`, `/fonts`, `/fixed-designs`, and `/size-guides`.
- Unknown top-level browser routes should show a polished in-app 404 state with a path back to Orders instead of silently opening an unrelated workspace. Unknown non-app HTTP routes should return a readable HTML 404 page.
- Selecting an item in a workspace's left detail column must update the URL with that item's stable id so operators can bookmark and reopen a specific order, production-batch design, preset, font, or size guide.
- Loading one of those item URLs must restore the matching top-level workspace and selected detail item after shared data has loaded; missing item ids should fall back to the workspace page URL instead of selecting an unrelated item silently.
- `Production Batch` should open the existing production batch workspace with the production batch and selected-order editor.
- The production batch design screen should show summary cards for total `Order Items`, `Complete`, and `In Progress` counts. `Order Items` should sum the quantity field across all order items in the batch.
- `Presets` should open a dedicated preset editor workspace for viewing, editing, and creating presets.
- `Size Guides` should open a dedicated size guide workspace for viewing, editing, and creating the named guide boxes used to constrain badge reel design sizes.
- `Fixed Designs` should open a dedicated workspace for uploading, viewing, versioning, downloading, and deleting reusable fixed SVG artwork.
- The `Fixed Designs` workspace should follow the shared two-pane production workspace layout style used by `Presets`, `Fonts`, and `Size Guides`: saved fixed design rows in a left navigation panel, with the selected fixed design preview and editor in a right editor panel on desktop-width screens.
- The `Fixed Designs` workspace should allow uploading new SVG files from the operator's computer.
- The Production Batch selected-design editor should offer `Save as Fixed Design` in the ellipsis menu that contains copy/paste settings, once the design has been saved.
- The `Save as Fixed Design` menu action should include the same compact save icon used by other save actions.
- `Save as Fixed Design` should open an in-app naming dialog. Its editable default name should come from the saved design text without carriage returns or line breaks.
- The resulting fixed design should preserve the saved design geometry while excluding the backing border, and should be stored in the shared fixed-design library.
- Replace line breaks with spaces and trim the default name. Require a saved design with no unsaved layout/text changes and completed, saved geometry analysis; explain unavailable actions with `Save this design first and wait for geometry analysis to finish.`
- Preserve physical size, relative placement, overlaps, and holes; include inserted fixed artwork but exclude every generated backing border. Create an independent library entry without replacing the batch design or assigning a preset. Reuse existing duplicate-name validation and app-wide working/error dialog requirements.
- The naming dialog should preview the face-only SVG, show immediate preparation and save progress, prevent duplicate submissions, preserve its name and geometry on failure, show actionable red errors, and restore focus to the ellipsis menu toggle on dismissal. Successful creation should offer `View Fixed Design` while leaving the operator in the Production Batch editor.
- Fixed-design capture should preserve supported SVG outline shapes, holes, and stroke presentation. Artwork with unsupported SVG effects, references, styles, or transforms must fail with conversion-to-outlines guidance rather than silently omitting geometry.
- Fixed designs captured from Production Batch should use black outline strokes with no fill for text and inserted artwork, while retaining their path geometry, physical dimensions, relative placement, and fill rules.
- Uploaded fixed SVG designs should be stored in Supabase so they remain available across sessions, operators, and deployments.
- Future fixed-design ingestion should preserve each uploaded SVG unchanged while generating a versioned normalized derivative for preview and production use. Normalization should sanitize the SVG, make units and transforms explicit, convert supported shapes to clean compound paths, and preserve holes through an appropriate fill rule; existing uploads should remain compatible through read-time normalization until regenerated derivatives are available.
- The `Fixed Designs` workspace should allow loading a new SVG version for an existing fixed design while keeping the same fixed design identity for saved designs that reference it.
- Uploading a fixed design whose active display name already exists should show a clear conflict message directing the operator to select the existing design and use `Load New Version`, rather than showing a generic management error.
- Loading a new fixed design version should use an in-app popup opened from the selected design's ellipsis menu. The popup should include a drag/drop upload area, a `Choose SVG File` button that opens a file selector, `Cancel`, and `Load Version`.
- The fixed SVG upload popup should show a preview of the selected or dropped SVG before the operator confirms the initial upload or new version load.
- Replacing a fixed SVG should use a new stored file version rather than reusing the exact same asset path, so previews, export, and CDN caches can resolve the updated SVG reliably.
- The selected fixed design editor actions should live behind an ellipsis menu rather than always-visible header buttons. The menu should include `Save Design`, `Load New Version`, `Download SVG`, and `Delete`.
- `Download SVG` should download the currently selected fixed design as an SVG file.
- The `Fixed Designs` workspace should allow deleting uploaded fixed designs with an explicit in-app confirmation.
- The `Fixed Designs` workspace editor should show a compact list of saved presets that use the selected fixed design below the fixed design editor, and each listed preset should link to that preset on the `Presets` page.
- Deleting a fixed design should not silently break existing saved designs that already reference that fixed design.
- Fixed design rows should use the same shared production workspace selector row style as the `Presets`, `Fonts`, and `Size Guides` workspaces.
- The `All Candlepin` preset must set every text line to the Candlepin font.
- The `Candlepin, Skywalk` preset must set the first text line to Candlepin and every subsequent line to Skywalk.
- The `Skywalk, Somekind` preset must set the first text line to Skywalk and every subsequent line to Somekind.
- The `Skywalk, Somekind` preset must set the second text line text height to 23 mm.
- The `Skywalk, Candlepin` preset must set the first text line to Skywalk and every subsequent line to Candlepin.
- Selecting a preset must overwrite all current per-line settings for the order so every line resets to the preset's predefined values, including font, letter bridge, line bridge where applicable, horizontal offset, and text height.
- Production preset definitions should move toward a schema-validated JSON source of truth instead of duplicating preset ids, labels, line rules, and listing-specific overrides across HTML and JavaScript.
- A preset JSON definition should include the preset id, preset name, base line defaults, per-line rules, and any listing-specific overrides that belong to that preset.
- Preset ids should remain stable once in use so saved batch data can continue resolving previously selected presets.
- The app should allow editing an existing preset and saving changes back into Supabase Postgres.
- The `Presets` page should follow the shared two-pane production workspace layout style used by `Production Batch` and `Size Guides`: preset selection in a left navigation panel, with the preset editor in a right editor panel on desktop-width screens.
- The `Presets` page should use row-based preset selection in the left navigation panel, matching the shared production workspace row-selection pattern rather than presenting the operator-facing selector as a dropdown.
- The `Presets` page editor panel should contain the preset name, reusable global defaults, reusable line rules, listing assignments, actions, and status for the selected preset.
- The `Presets` page editor actions should include `Save Preset`, `Cancel`, and `Delete Preset`; `Cancel` should be enabled only after starting a new preset draft or changing the selected preset, and should discard an unsaved preset draft or revert edits to the selected saved preset.
- Starting a new preset draft from the Presets page should focus the preset name field and set its helper placeholder to `Enter preset name`.
- Live preset edits should save to Supabase Postgres so changes propagate across sessions and environments.
- On startup, presets should load from Supabase Postgres before falling back to bundled defaults for an empty development database.
- The app should allow creating a new preset from the current design-editor layout state.
- On the design editor screen, choosing `Save as New Preset` should open an in-place dialog that asks for the preset name, save the inferred reusable preset, add it to the preset dropdown, select it for the active design, and keep the operator on the design editor screen instead of switching to the preset editor page.
- The `Save as New Preset` flow should infer reusable preset structure instead of freezing a one-off order snapshot.
- Shared values across every text line should become preset `lineDefaults`.
- First-line-only differences should become a `first` line rule.
- Shared differences across every line after the first should become a `remaining` line rule.
- Remaining one-off line differences should become `index` line rules.
- Preset creation and editing must not store order-specific text inside preset definitions.
- Per-line preset and saved-order data must persist the `Lock Text Height` setting so reusable presets and restored batch items preserve which lines are protected from automatic fit resizing.
- Allow font selection per line of text.
- The app should provide a top-level left navigation item named `Fonts` for managing workspace fonts.
- Font management should be workspace-wide so signed-in operators in the same Supabase workspace see and use the same uploaded fonts.
- The `Fonts` workspace should allow uploading new font files from the operator's computer.
- Uploaded fonts should be stored in Supabase so they remain available across sessions, operators, and deployments.
- Every workspace font should be usable in order item designs and reusable presets while that font is active.
- Saved designs and presets that reference a custom font must preserve that font id even if the current font registry refresh cannot load the font record; the UI may show the font as missing, but it must not silently rewrite the line to Candlepin.
- No font should have special runtime behavior or permissions because it originated as a bundled, built-in, production, or uploaded font.
- Candlepin, Skywalk, and Somekind should be inserted as ordinary seed rows when a new environment is built. Their stable ids should remain `candlepin`, `skywalk`, and `somekind`, but those ids must not grant special application behavior.
- Fonts must never be physically deleted through the application. Operators should archive fonts that should no longer be assigned and should be able to restore archived fonts.
- Archiving should be available for every font, including the initially seeded Candlepin, Skywalk, and Somekind fonts.
- Archived fonts must remain loadable for browser preview, connectedness analysis, and export so active or archived presets and saved designs that already reference them continue to work.
- New font assignments must offer only active fonts. When an existing preset or saved design references an archived font, its current archived selection should remain visible and resolvable but should not make that font available for other new assignments.
- The `Fonts` page should hide archived fonts by default and provide an unchecked `Show archived fonts` checkbox that controls whether archived fonts appear in the font library list.
- The `Fonts` workspace should allow overwriting any workspace font by uploading a new version while keeping the same font identity for designs and presets that reference it.
- Replacing a font should use a new stored file version rather than reusing the exact same asset path, so previews, analysis, export, and CDN caches can resolve the updated font reliably.
- Each workspace font should have a `Use bridging for this font` checkbox on the `Fonts` page. Bridging defaults on for existing fonts, but operators can turn it off for naturally connected cursive fonts so preview layout, completed analysis, export geometry, and cached builds do not add letter or line bridge overlap for that font. When bridging is off, letters should follow the font's natural glyph advance and built-in cursive connections rather than being repositioned by overlap/contact search.
- The `Fonts` workspace font rows should use the same shared production workspace selector row style as the `Presets` and `Size Guides` workspaces.
- The `Fonts` workspace editor should show a compact list of saved presets that use the selected font below the font editor, and each listed preset should link to that preset on the `Presets` page.
- The `Fonts` workspace must not label or distinguish fonts as built-in versus uploaded. Each row should show a small preview line with the font name rendered in that font.
- If a font file cannot be loaded, the app should show an explicit font-load warning rather than silently presenting a fallback font as though it were the selected font.
- The selected font editor should include a multi-line preview text field above the large preview. The default preview text should be the uppercase alphabet followed by the lowercase alphabet on the next line, and the large preview should render the current field contents in the selected font.
- The selected font editor should save display-name changes through an explicit `Save` button that is enabled only while the display name has unsaved changes.
- Allow horizontal-only stretching per line of text so operators can make a line wider without making it taller.
- Per-line `Horizontal Stretch` controls should allow values up to `200%`.
- Allow vertical-only stretching per line of text so operators can make a line taller without making it wider.
- Per-line `Vertical Stretch` controls should allow values up to `200%`.
- Provide one control group per text line.
- Each per-line control group must include a Font dropdown, Letter Bridge slider, Horizontal Offset slider, Text Height slider, Horizontal Stretch slider, and Vertical Stretch slider.
- Every slider on the design and preset editing interfaces must pair its right-side readout with a compact editable number field that preserves the existing control-row footprint, exposes native up/down stepping, uses the slider's minimum, maximum, and step, and stays synchronized with the slider in both directions.
- Slider number fields must display millimeters or percentages in the same compact value area. Global stretch fields must show an editable `Mixed` placeholder when line values differ, and committing a value there must apply it to every text line.
- The Production Batch editor Text Height control should allow values down to 5 mm.
- Each per-line control group must also include a `Lock Text Height` control that prevents automatic boundary-fit resizing from changing that line's configured text height.
- Each per-line `Text Height` slider must keep the authored text height as its internal control value while showing the current fitted text height produced by automatic size-guide resizing as the primary displayed millimeter value; for unlocked lines, that displayed fitted value updates when the slider is released, while locked text-height lines update the displayed value during slider movement.
- Editing an unlocked line's fitted `Text Height` number field must translate the requested fitted height back to the corresponding authored slider value before recalculating the layout.
- The `Lock Text Height` control should appear inline with the rest of the line controls and should not render inside its own bordered subsection.
- Each per-line control group after the first must also include a Line Bridge slider for controlling the connection to the line above it.
- Add or remove per-line control groups automatically as the user adds or removes text lines.
- Remove the current non-functional `Font (Line 1)` and `Font (Line 2)` dropdowns from below the order text field once the per-line control groups exist.
- Allow controlled overlap between adjacent letters.
- Treat 0.5 mm as the current default target for the connecting tab or bridge between neighboring letters in Candlepin layouts.
- Interpret the letter bridge target as the minimum length of the largest connected overlap tab between adjacent letter shapes, measured along that overlap component's longest horizontal or vertical span, rather than as the overlap's horizontal width. The placement engine should stop at the first offset that creates a long enough connected tab so letters remain legible and do not blend together more than needed.
- Allow controlled overlap or contact between multiple text lines.
- Treat 0.5 mm as the current default target for the connecting bridge between neighboring lines in Candlepin layouts.
- For multi-line Candlepin layouts, slide each lower line upward until the actual visible line shapes overlap by the configured line-bridge target.
- For the `All Candlepin` preset with the three-line text `What` / `do you` / `mean?`, outline-based completed-design analysis should produce no more than two face-layer pieces.
- Center multi-line layouts by each line's actual visible shape bounds, not by rough text boxes or font advance widths.
- The rendered text geometry must fit within the active preset's selected maximum bounding rectangle. The current default maximum bounding rectangle is 2.2 inches wide by 1.5 inches tall.
- Scale the text proportionally to make the best use of the active preset's selected maximum bounding rectangle, scaling up or down as needed so the text fills as much of the allowed space as possible while still staying within that rectangle.
- Support additional size guides beyond the current 2.2 inch by 1.5 inch guide.
- Operators must be able to create new size guides from the UI for testing and production setup, without editing source files or redeploying the app.
- Each size guide must define a maximum rectangle. Minimum width and minimum height are optional; omitted minimum dimensions should be treated as unconstrained for authoring and default to the matching maximum dimension for stored geometry.
- The size guide editor should live on its own `Size Guides` page rather than inside the preset editor.
- The size guide editor should include a live preview of the max rectangle, optional min rectangle, dimension labels, and optional centered circle from the fields currently being edited.
- The `Size Guides` page should follow the shared two-pane production workspace layout style: saved size guide rows in a left navigation panel, with the full size guide editor in a right editor panel on desktop-width screens. The editor panel should contain the number fields, preview, actions, and status.
- Clicking a saved size guide row should load it into the editor directly; size guide rows should not include a separate `Edit` button.
- The `New Guide` action should sit at the top of the left size-guide navigation panel. `Save Guide`, `Cancel`, and `Delete Guide` should sit at the top right of the size-guide editor panel.
- `Cancel` should be enabled only after starting a new size-guide draft or changing the selected guide, and should discard an unsaved size-guide draft or revert edits to the selected saved size guide.
- Clicking `New Guide` should immediately show a selected unsaved draft row in the size-guide navigation list.
- The size guide dimensions field should be read-only and derived live from the maximum dimensions as `W x H`, showing the entered dimension immediately while the other dimension is still blank.
- Size guides may have an optional operator-entered name (up to 80 characters), edited in a `Name (optional)` field in the size guide editor. Names are optional for now; unnamed guides continue to be identified by their dimensions.
- Several size guides may have the same dimensions (for example a named guide and an unnamed one). Saving must not fail because another guide has the same `W x H` label.
- Anywhere a size guide's dimension label is displayed (size guide selector rows, the `Size Guide` selects in `Global Settings` and preset `Global Defaults`, and size guide editor status messages), a named guide should show as `Name (W x H)`; an unnamed guide shows only `W x H`.
- Renaming a size guide without changing its dimensions or circle does not change geometry and must not invalidate saved or completed designs that use that guide.
- The `Size Guide` selects in `Global Settings` and preset `Global Defaults` should end with a built-in `None` option (December 23, 2026) for listings that are not name badges and have no personalized text, such as a fixed design only. `None` draws no guide box, circle or labels in the preview, which frames the design itself. With `None` the `Design Text` field is disabled and its text, and the text line controls, are left out of the preview, build and export. The text is kept, not cleared, so switching back to a size guide restores it. `None` is not a stored size guide and does not appear on the `Size Guides` page; designs and presets record it as a separate flag (`designs.size_guide_none`, `presets.default_size_guide_none`) with a null size guide id.
- Size guide editor fields should use compact spacing so production dimensions can be scanned and edited without excessive vertical spread.
- The active size guide must be a global layout setting selected in the `Global Settings` card and saved as part of reusable presets.
- Treat `Text Height` as the authored physical size for each line in millimeters.
- When a line's `Lock Text Height` control is enabled, preserve that line's authored text height during automatic boundary-fit resizing instead of scaling it with the rest of the design.
- Automatic boundary-fit resizing should continue scaling unlocked lines proportionally to make the best use of the active preset's selected maximum guide box.
- `Horizontal Stretch` must remain editable and continue affecting final rendered geometry even when `Lock Text Height` is enabled, because the lock applies only to authored text height.
- `Vertical Stretch` must remain editable and continue affecting final rendered geometry even when `Lock Text Height` is enabled, because the lock applies only to authored text height.
- If one or more locked lines prevent the final design from fitting within the guide box, preserve the locked text height and allow the final design to overflow the guide rather than silently breaking the lock.
- Manual edits to `Text Height` must continue working when `Lock Text Height` is enabled; the lock only prevents automatic fit resizing from changing the line's authored text height.
- Horizontal-only stretch must contribute to the measured text width and connectedness analysis while preserving the intended line height as much as practical.
- Vertical-only stretch must contribute to the measured text height and connectedness analysis while preserving the intended line width as much as practical.
- The backing border does not need to fit within the 2.2 inch by 1.5 inch text guide limit and may extend beyond it.
- Detect whether text geometry is connected as a single piece.
- Show a visual preview of the text and backing layer.
- Keep the live on-screen preview fast and responsive while the user types or adjusts controls.
- The live editing preview may use a faster browser-rendered path than the export pipeline, as long as it stays visually trustworthy for layout decisions.
- The analyzed preview backing silhouette should render in `rgb(255, 0, 0)`.
- Connectedness checks and other heavier geometry analysis should not run during routine typing or slider adjustments; they should run when the operator explicitly clicks `Complete`.
- When a design's settings have not changed since the last save, the app should reuse its most recently saved analyzed export-ready geometry for batch revisit and SVG export instead of recomputing the same layout and paths again.
- Production batch saves must keep working as the batch grows. The hosting platform rejects request bodies over 4.5 MB (HTTP 413), so a save sends only the changed orders when it can, and leaves out any stored analyzed geometry the server already has; the server restores that geometry from its stored copy. A save rejected as too large must show an error that says so, keeps the operator's changes, and suggests completing or removing finished orders.
- A save that changes only some orders must not read or return the whole batch: the server's conflict check loads only the orders being saved, and the response contains only those orders. Stored analyzed geometry averages about 100 kB per design (4.5 MB for a 44-order batch on 2026-12-06), so reading it all made single-field saves take several seconds. A new order item is also saved on its own: a scoped save adds an order item it creates (one with no existing database row) to the end of the batch, including right after another operator completed the batch. Scoped saves never add back an order item that already exists, so a stale tab cannot restore an item that was completed, skipped, or removed, and they never remove membership.
- The app sends production-batch saves one at a time. A save that starts while another is in flight (for example a color, text color, or quantity save during a background autosave) waits for it to finish, so it sends the revisions that save returned instead of stale ones and is not rejected as a revision conflict. Page-unload keepalive saves are the exception and are sent immediately.
- Add a `Weld Exported Design` checkbox directly below the order text field.
- The `Weld Exported Design` checkbox must default to checked.
- Add a global `Horizontal Stretch` slider in the Global controls box.
- The global `Horizontal Stretch` slider should allow values up to `200%`.
- The global `Horizontal Stretch` slider must overwrite every current text line's per-line `Horizontal Stretch` value when adjusted.
- When all text lines share the same horizontal stretch value, the global `Horizontal Stretch` slider should display that shared value; when lines differ, its readout should indicate a mixed state until the operator adjusts it.
- Add a global `Vertical Stretch` slider in the Global controls box.
- The global `Vertical Stretch` slider should allow values up to `200%`.
- The global `Vertical Stretch` slider must overwrite every current text line's per-line `Vertical Stretch` value when adjusted.
- When all text lines share the same vertical stretch value, the global `Vertical Stretch` slider should display that shared value; when lines differ, its readout should indicate a mixed state until the operator adjusts it.
- The preview area should include non-exported guide geometry for the active size guide, and the rendered design should be centered within the active maximum rectangle on screen.
- The preview guide should show both the active size guide's maximum rectangle and minimum rectangle, matching the box guide style.
- The preview guide should include a non-exported centered circle only when the active size guide defines a circle diameter. The default 2.2 inch by 1.5 inch guide uses a 1.25 inch circle; guides with no circle diameter should render no circle.
- The preview guide should use thin solid `rgb(12, 150, 217)` strokes instead of dashed strokes.
- The outer preview box, optional centered circle, and inner reference lines should all use a `0.05px` stroke in the on-screen preview.
- The preview guide should include four inner reference lines, with one inset vertical line near each side and one inset horizontal line near the top and bottom, matching the production reference template.
- The two inner vertical guide lines should be 1.6 inches apart.
- The two inner horizontal guide lines should be 1.1 inches apart.
- The preview should center the visible text geometry within the guide box, even when the backing border extends beyond the guide area.
- The active preview guide box should remain visible even when there is no active text.
- The preview guide box should show dimension labels for the active size guide outside the box.
- On touch devices, operators should be able to pinch directly on the design preview to zoom in and out for inspection.
- On touch devices, operators should be able to drag directly on a zoomed design preview with one finger to pan around the design.
- Preserve legibility while minimizing separate acrylic pieces.
- The `Backing Border` slider must remain a single global control for the whole design rather than a per-line control.
- The global `Backing Border` slider should appear below all per-line control groups.
- Export designs as SVG for current production use.
- SVG export must produce vector path definitions, not embedded raster image data.
- Exported SVG face and backing paths must use a solid fill color of RGB(255, 0, 0).
- When imported Etsy color metadata is available, exported SVG output must add an `Arial` color-value label to the right of the backing layer for each exported design instance, with a 9 mm font size so the label remains easy to read in single-design and batch export files.
- The exported color label should contain only the imported color value, not the word `Color` or any quantity text.
- When `Weld Exported Design` is checked, exported face-layer paths must be welded/unioned so overlapping letters do not create internal cut lines.
- When `Weld Exported Design` is unchecked, SVG export may preserve overlapping letter contours without welding so the overlaps remain visible and editable.
- Keep layout and geometry logic separated from UI code so geometry behavior can be tested independently.
- Represent units explicitly and clearly distinguish inches from millimeters and any internal geometry units.
- Add tests around geometry behavior as implementation matures, especially for connectedness detection and overlap behavior.
- Keep the first screen focused on the layout tool itself rather than a landing page.

## Test Requirements

- Treat testing as a production requirement, not a later cleanup task.
- Keep geometry, layout, and export logic separated from UI code so those behaviors can be tested directly without depending on browser rendering.
- Add automated tests for geometry behavior whenever geometry logic changes in a way that could affect manufacturability, layout correctness, or export output.
- Prioritize automated test coverage for connectedness detection, neighboring glyph overlap behavior, multi-line overlap behavior, backing silhouette generation, explicit unit conversion, and SVG export path correctness.
- Prefer deterministic test inputs and assertions so geometry regressions can be caught reliably across environments.
- When a change affects the UI, the agent must verify the affected workflow in a browser before considering the work complete.
- Browser-based UI verification is required for any user-facing layout, control, preview, batch, import, save, or export interaction that was changed.
- Browser UI verification should confirm both behavior and presentation, including control visibility, control state changes, preview updates, and basic usability of the modified flow.
- Browser UI verification may be supported by automated browser tests, manual browser checks, or both, but some direct browser validation is required whenever UI changes are made.
- If browser-based UI verification cannot be completed for a UI change, that limitation must be reported clearly along with the reason it could not be performed.
- Local Playwright runs should default to the current checkout or worktree's own dev server URL rather than silently inheriting a preview deployment URL from `.env.local`.
- Preview-targeted Playwright runs should be an explicit opt-in workflow so multiple local worktrees can run browser tests on the same machine without colliding or accidentally testing the wrong deployment.

## Current Production Workflow Requirements

- Support entering or pasting multiple Etsy orders into a session so the user can work through them one at a time.
- Support adding Etsy orders one at a time because the Etsy orders page may not provide an easy way to copy all customer names at once.
- Make order boundaries explicit so a two-line order, such as a name plus credentials, cannot be confused with two separate one-line orders.
- Use a left-side order navigation area for the Etsy order list.
- Selecting an order from the left navigation should show that order's text editing screen on the right.
- Show no active order editor before an order has been added.
- Clicking Add Order should immediately add a new row to the left-side order list, select that order, and show the editor on the right.
- The selected-order editor should focus on editable design text and layout settings rather than a separate editable design-label field.
- Allow each order to store its own customer text and layout settings, including letter bridge, line bridge, text height, backing border, and guide visibility.
- Provide a way to save the current preview and settings for the active order before moving to the next order.
- Clicking `Save` should immediately save the active design text and layout settings, mark the batch item complete, and disable both primary save buttons until the design changes again.
- Clicking `Save` should also start face analysis and cache the export-ready geometry tied to that completed state in the background without advancing to another design.
- Clicking `Save & Next` should perform the same save, complete, and background-analysis work as `Save`, then advance immediately to the next batch item that is not already complete or exported when one exists while caching and production-batch persistence continue in the background.
- The selected-order `Save` button state should depend only on whether the active design has unsaved text or layout changes, not on whether background analysis and export-geometry caching have finished.
- Show which orders are not started, in progress, complete, or exported so a batch of orders can be completed without losing track.
- The production batch should show a compact per-design face-analysis indicator: a small spinner while background analysis is running, a checkmark when the completed face layer is one connected piece, or a warning sign with the compact piece count when the completed face layer has multiple disconnected pieces.
- Allow saved orders to be reopened for adjustment without losing their previously saved settings.
- The active order editor should include a button for exporting the selected design as an SVG.
- The active order editor should also include a button near `Export This Design` for copying the current design's generated SVG to the clipboard.
- The left-side order navigation should include a button above the order list for exporting all batched designs that have text entered.
- The left-side order navigation should also include a button near `Export All Designs` for copying the generated batch SVG for all batched designs with text to the clipboard.
- Export and copy actions should use the most recently saved analyzed geometry for each design rather than running fresh analysis implicitly.
- Orders with unsaved layout changes should be completed again before they can be exported or copied.
- Batch export should export every batched order that has text entered after each of those orders has been explicitly completed and analyzed.
- Batch export should skip blank orders rather than producing empty geometry for them.
- Export should treat imported Etsy quantity as the number of copies to place in the SVG output for that design.
- When quantity is greater than `1`, the export should repeat that design the requested number of times, stacked vertically using the same production pitch as other exported designs.
- Support importing Etsy order data from a seller orders page export so production sessions do not require manual retyping.
- The first Etsy import target should accept an Etsy orders HTML save exported from the browser.
- The repository docs folder includes a sample Etsy orders HTML export at `docs/Orders - Etsy.html` for import development and testing.
- The import pipeline should extract at minimum the Etsy order number, the Etsy listing ID, and every Personalization text value present on each order line item.
- The import pipeline should treat Etsy `transaction_id` as the preferred line-item identity when it is available, because one Etsy order can contain multiple personalized line items with the same order number.
- The import pipeline should also extract the Etsy `Color` variation value when it is present on the line item and store it with the imported design metadata.
- Some Etsy listings name the backing color variation `Pattern` instead of `Color` (for example order 4241446592). Treat `Pattern` (like `Heart Color`) as the item's `Color`, matched case-insensitively. When the imported color comes from a variation whose label contains `Pattern` (case-insensitive, e.g. `Pattern` or `Pattern Choice`), store it with `Pattern: ` prepended (for example `Pattern: Leopard`), without doubling an existing prefix. Exact `Color`/`Heart Color`/`Pattern` labels are checked before other labels containing `Pattern`.
- Imports must also store a `Text Color` with each order item (`order_items.text_color`). Use the listing's text color variation when present: an option named `Text Color`, `Name Color`, `Font Color`, `Letter Color`, `Letters Color`, or `Lettering Color` (or the `Colour` spelling). Otherwise default to `White`, except when the item's `Color` contains the word `White` (case-insensitive), in which case the text color is `Black`. The same default applies to Amazon and clipboard imports, which have no text color variation.
- Orders imported before text color capture have no stored text color; readers derive it from `Color` with the same rule. Re-importing an existing item fills a missing stored `Color` or `Text Color` from the listing but never overwrites a stored value.
- The selected-order editor shows `Text Color` as a row below `Color`, highlighted when it is not `White`. It has the same pencil, save, and cancel actions as `Color`: editing starts from the displayed value (including a derived default), saving a new value stores it on the order item, and deliberately clearing the field and saving removes the stored value so the color-based default applies again.
- Text color follows the same protection as color: ordinary text, layout, draft, and production-batch saves preserve the stored `order_items.text_color`; only an explicit text color edit followed by Save may change it, scoped to the selected item with working/error feedback and revision-conflict protection.
- The Orders page order detail shows each item's `Text Color` directly below `Color`, using the stored value or, for older orders, the same derived default.
- The import pipeline should also extract the Etsy line-item quantity when it is present and store it with the imported design metadata.
- The import pipeline should prefer the embedded Etsy page data model when available rather than relying only on visible DOM scraping, because the saved page includes structured order and transaction data.
- The import flow should support a browser-side helper path, such as a User JavaScript and CSS script, that can copy structured order payloads directly from the live Etsy orders page.
- The first import implementation should use a clipboard workflow driven by a User JavaScript and CSS helper on the live Etsy orders page.
- The repository docs folder includes a sample clipboard payload at `docs/sample-clipboard.txt` for clipboard-import development and testing.
- The `Orders` workspace should provide an operator-initiated `Import from Etsy` action backed directly by Etsy Open API v3; ShipStation should not be a required intermediary for Etsy imports.
- Amazon imports should store ShipStation's marketplace `payment_date` as the order date when available and fall back to the shipment's required `created_at` timestamp when ShipStation omits the payment date; the application's later database import timestamp must not be substituted.
- The first Etsy API import release should use on-demand synchronization rather than scheduled or webhook-driven background synchronization.
- The Etsy API import should retrieve only paid, non-cancelled, unshipped receipts and should create one order item per Etsy transaction.
- The Etsy API import should use Etsy `transaction_id` as the permanent order-item identity, skip transactions already stored in the workspace, and never overwrite an operator-edited or protected design.
- The first Etsy API import after connection should use a 90-day lookback; later imports should use a saved high-water timestamp with an overlap window while retaining transaction identity as the final deduplication authority.
- An Etsy API import must not advance its high-water timestamp when any eligible receipt's transaction discovery fails; successfully discovered transactions may still import, and the failed receipt must remain eligible for retry.
- Failed receipt discovery should count expected failed items from a valid nonnegative `transaction_sold_count`, falling back to one item when that count is absent or invalid, and progress totals must include those failures.
- An active Etsy import must renew its owner-scoped ten-minute lease at least every five minutes during receipt discovery and item processing; losing ownership must terminate the run without advancing the cursor.
- Etsy import streaming must respect response backpressure and stop/release the import lease when the client disconnects or the response transport fails.
- One on-demand Etsy API import is capped at 5,000 eligible receipts or expected transaction items; an oversized run must fail safely without advancing its cursor.
- September 15, 2026: Individual normalization or persistence failures must preserve the sync timestamp so the next on-demand import revisits unresolved orders. Optional listing/image enrichment may still fall back to receipt data when a complete order can be persisted. Abort, authorization, global, lease, discovery, transport, and size-limit failures must not advance the timestamp.
- Temporary Etsy order persistence failures must receive up to two automatic retries with one- and two-second delays. Validation/authorization failures must not be retried automatically, and cancellation or loss of the import lease must stop the run.
- Retrying an order must safely recover a missing design or untouched draft with no saved lines. Design initialization and line creation must be transactional, preserve operator edits and protected designs, and not create duplicate order items.
- Failed Etsy order numbers must be visible in the import result, with guidance to run Import again to retry unresolved orders. Import remains on demand; retries during a run do not introduce background scheduling.
- Etsy API access must use server-side OAuth 2.0 Authorization Code with PKCE and request only the `transactions_r`, `shops_r`, and `listings_r` scopes. All three are read only.
- Etsy Keystring, Shared Secret, token-encryption key, and decrypted OAuth tokens must remain server-side and must never be exposed to browser code, logs, or version control.
- Workspace Etsy OAuth tokens should be encrypted before database storage, and the Etsy connection table should be inaccessible to ordinary browser database clients.
- The Etsy API importer must support multiple transaction variation values with `property_id: 54`, must not require the question name to be `Personalization`, and must preserve question labels and values in source metadata.
- The repository includes a sanitized Etsy Open API transaction reference fixture at `tests/fixtures/etsy-font-choice-transaction.json`. Use it for Etsy personalization/font-selection development and regression testing; it preserves the API structure that reports both free-text personalization and a font dropdown as separate `property_id: 54` variations.
- Usable Etsy text personalization responses should initialize design text in Etsy's returned order with one response per line; file-upload URLs should be preserved as references without becoming design text.
- Etsy listings may validly require no personalization. Missing, blank, or file-only Etsy personalization must not by itself mark an imported item as needing customization review.
- Listing-image or other enrichment failures should not block an otherwise valid Etsy transaction, and isolated receipt or transaction failures should not roll back unrelated successful imports.
- Etsy API imports from the `Orders` workspace should persist through the existing Orders import path and should not automatically add imported items to the active production batch.
- While an Etsy import is running, the Orders workspace must show an animated spinner inside the disabled import button and expose the button's busy state accessibly; it must not show a separate progress card or progress bar.
- Etsy import completion feedback should appear in a summary card that separately reports newly imported, already present, customization-needed, and failed item counts.
- The Etsy import summary card must provide a small right-aligned X button that dismisses the card after review.
- Showing the Etsy import summary card must not overlap or obscure the Orders filters, the `Select all visible` control, or the first order row at supported viewport sizes.
- Amazon order and customization import should be designed and implemented separately from the Etsy API import.
- The Orders workspace header should keep `Paste` and the Orders ellipsis menu visible without horizontal overflow. The ellipsis menu should contain an `Import` group with `Import Etsy` followed by `Import Amazon`, then the existing `Orders` action group.
- ShipStation automation should add the `Customization Needed` tag when an Amazon order is imported into ShipStation.
- The operator-initiated ShipStation-backed Amazon import should process only pending shipments in the configured Amazon ShipStation store that carry the exact `Customization Needed` tag.
- ShipStation API credentials, signed Amazon customization URLs, downloaded archives, and customer customization data must remain server-side and must not be exposed in browser responses, logs, or version control.
- The Amazon importer should process every ShipStation line item in each eligible shipment, using the ShipStation product title rather than the original Amazon title in operator-facing imported data and appended ShipStation notes.
- For line items with a `CustomizedURL` option, the importer should download the Amazon Custom ZIP archive and use its JSON `customizationData`; XML, image, and SVG archive entries should not be used for text import.
- ShipStation can overwrite an imported order when it syncs with Amazon again, which removes the customization options and restores `CustomizedURL`. Each import should write the options back to pending, already imported Amazon shipments whose item has `CustomizedURL` as its only option, without re-importing the item, changing tags, or changing order amounts.
- Amazon customer preview (December 16, 2026): the importer also keeps the picture Amazon showed the customer from the same archive (a JPEG or PNG entry; one whose name contains `preview` or `snapshot` wins, otherwise the largest; at most 5 MB). It is saved after the item persists, in the private `amazon-customization-previews` storage bucket at `<workspace id>/<order item id with ":" as "_">.<jpg|png>`, replacing the previous picture on re-import. A missing or failed preview never fails or warns the import; it is only logged in server diagnostics. The design page shows it beside the listing image for Amazon orders ("Amazon preview"; click opens full size) through a one-hour signed URL from `GET /api/orders?view=amazonPreview&orderId=<id>`, and hides it when the order has none. A failed load shows a red inline error, never a dialog. Orders imported before this change have no saved preview.
- Amazon customization fields whose names begin with `^` must be excluded from ShipStation notes, app source metadata, and editable design text.
- Human-readable Amazon configuration selections should be retained in imported source metadata and appended ShipStation notes, while only customer-entered free-text fields should initialize editable design lines.
- Amazon shipments with multiple line items should append one clearly labeled `Notes to Buyer` customization block per item (`Amazon Customization -- <ShipStation product title>`), each holding all of that item's customization lines. Blocks do not include an `Amazon Order Item` line.
- Only when the full per-item blocks would exceed the ShipStation `Notes to Buyer` limit are they consolidated: the product title (when every customized item shares it) and note lines identical across every customized item (such as fonts or badge reel type) are written once in a header above the item blocks. When titles differ but lines are shared, the header is titled `Amazon Customization -- All Items` and each block keeps its own title. If even the consolidated notes do not fit, the update is rejected with a warning instead of truncated.
- Amazon customization blocks appended to ShipStation `Notes to Buyer` must preserve existing notes and must be idempotent: a shipment whose notes already contain an `Amazon Customization -- ` line (or a legacy `Amazon Order Item:` line) is not appended to again, so retries do not duplicate content.
- Updating ShipStation `Notes to Buyer` during Amazon import must preserve the shipment's carrier, service, shipping rule, package type, weight, dimensions, insurance, label messages, product/customs package metadata, and other mutable package configuration. The update payload must exclude read-only ShipStation package fields.
- ShipStation `Notes to Buyer` updates for Amazon Buy Shipping shipments must include the shipment's existing `items` array because ShipStation requires it.
- The Amazon importer should create one app order item for every ShipStation line item, including items without usable customization; items without usable free-text customization should be marked `No personalization text`, unless the product's type does not need text (see Amazon Alerts).
- ShipStation-backed Amazon imports should use Amazon order-item IDs as durable imported item identities, must not overwrite existing app items, and should import into Orders without automatically adding items to the active Production Batch.
- Concurrent Amazon imports for one workspace must be prevented with an owner-scoped ten-minute lease; active imports must renew the lease at least every five minutes and must not renew or release a lease owned by another run.
- Each normalized Amazon shipment batch must persist its new order items, designs, and ordered design lines atomically so a malformed item cannot leave partial app data.
- The Amazon importer must not add or depend on the legacy `Amazon Customization Imported` tag.
- A ShipStation shipment should have its `Customization Needed` tag removed only after its Notes to Buyer update and all app item persistence operations have succeeded or been recognized as already complete, and every shipment line item has usable customization text.
- If any shipment line item lacks usable customization text, or persistence or Notes to Buyer synchronization fails, the `Customization Needed` tag must remain so the shipment stays visible and retryable.
- One Amazon shipment's failure must not stop other eligible shipments; failed shipments should retain the `Customization Needed` tag and remain retryable.
- Amazon import completion feedback should separately report processed shipments, imported app items, existing app items, shipments not awaiting customization, customization-needed items, non-blocking ShipStation synchronization warnings, and failures.
- When a ShipStation Notes to Buyer update or `Customization Needed` tag removal cannot complete, the Amazon completion dialog must remain a successful import result when no blocking failures occurred, show the warning count and every supplied safe per-shipment warning detail, and identify each affected Amazon order number and synchronization action without exposing customer data or upstream error text. Service, API, browser validation, and UI rendering must not impose a fixed count cap on safe warning details. Safe warning details must remain visible when the same completion also reports one or more import failures.
- When an Amazon shipment fails, the completion dialog must identify the affected order and show a friendly, application-authored reason for the exact safe pipeline stage that failed; it must not expose provider error text.
- Production diagnostics for an Amazon shipment failure must retain matching sanitized validation metadata (including the affected order identity and safe stage) so operators and support can correlate the dialog result with the production log.
- Complete raw ShipStation error response bodies must be recorded in trusted server logs, capped only to control log volume. Raw ShipStation response bodies and provider-supplied messages must remain prohibited from API responses, browser feedback, client telemetry, database records, and persisted diagnostic metadata.
- Amazon imports with partial shipment failures must preserve the successful-result metrics and summaries for shipments and items that completed; failure details must supplement rather than erase those metrics.
- Automated Amazon imports must emit correlated, non-throwing structural diagnostics for customization retrieval, normalization, font enrichment, and persistence; each per-shipment failure must identify its exact safe pipeline stage.
- Except for the bounded `rawShipStationResponse` field on trusted server-side shipment-failure logs, Amazon import diagnostics must expose only safe structural counts, trusted product-defined customization labels, internal identifiers, and persistence outcomes. All other diagnostic fields must exclude raw payloads, customer-entered values and customer font names, buyer/contact data, customization URLs, credentials, authorization data, unsanitized messages, and stacks; logger failures must never change an import result.
- Imported listing IDs should be usable to auto-select the app preset for each imported order.
- Imported Etsy listing metadata should include the listing title and the 75 by 75 listing image URL when those fields are present in the Etsy order data.
- Imported order items must persist a nullable `Ship By Date` as a calendar date without timezone-driven day shifts.
- The Etsy `Copy Orders` browser helper must retrieve Ship By Date from Etsy order fulfillment data.
- The Amazon `Copy Orders` browser helper must retrieve Ship By Date from the Seller Central order summary.
- Etsy API imports must retrieve Ship By Date from the transaction `expected_ship_date` field.
- Etsy API imports must retain the transaction's original nullable `expected_ship_date` epoch value as `source_json.expected_ship_date` on each order item alongside the normalized `ship_by_date` calendar date, without retaining the complete raw Etsy transaction payload.
- The Orders workspace must show Ship By Date in grouped order rows and selected order-item details, using the earliest available date for grouped multi-item orders.
- The app should maintain a configurable mapping from Etsy listing ID to production preset name.
- The current preset mapping must include Etsy listing ID `1884223710` to `Skywalk, Somekind`.
- Etsy listing ID `1884223710` must also apply a listing-specific per-line default of `21 mm` text height on line 2 while keeping the rest of the `Skywalk, Somekind` preset defaults unchanged.
- The current preset mapping must include Etsy listing ID `4439916732` to `Candlepin, Skywalk`.
- Etsy listing ID `4439916732` must also apply a listing-specific per-line default of `44 mm` text height on line 1 while keeping the rest of the `Candlepin, Skywalk` preset defaults unchanged.
- The current preset mapping must include Etsy listing ID `4465975709` to `Skywalk, Candlepin`.
- Etsy listing ID `4465975709` must also apply a listing-specific per-line default of `21 mm` text height on line 2 while keeping the rest of the `Skywalk, Candlepin` preset defaults unchanged.
- Imported Etsy data should create one order item per personalized Etsy line item rather than one order item per Etsy order.
- Because one Etsy order may create multiple order items, user-facing batch and editor language should refer to designs, order items, or batch items rather than assuming one row always equals one Etsy order.
- Imported production batch rows should display the Etsy order number, imported listing/product image when available, `Buyer: <buyer name>`, and `Personalization: <personalization>`. Listing titles should remain available as image alt/reference metadata but should not render as row text.
- Re-importing a later Etsy batch must preserve any order items already present in the current production batch instead of overwriting them.
- During import, any Etsy line item that already exists in the current production batch should be skipped so the operator can import only newly arrived orders into the same working batch.
- Imported order items and subsequent design edits should persist across a browser refresh through Supabase Postgres during the current batch workflow.
- Batched designs must be automatically available across browsers and locations for authorized users without requiring a manual export or import handoff step.
- Shared batch state should use Supabase Postgres as the source of truth instead of treating browser local storage as a saved record.
- The hosted batch solution should use Supabase Postgres for authentication-aware, structured shared records and a practical path to live multi-browser updates.
- Batch ownership should belong to a shared workspace or operational batch context rather than to an individual user account.
- Authenticated users should control access to shared production batches and provide audit history, but user accounts should not own the batch, order-item, design, preset, or size-guide data model.
- Shared storage should use a Supabase-backed design with shared workspace batches, authenticated access, and room for future realtime updates.
- Shared batch access should require authenticated operator sessions rather than anonymous browser access.
- The first in-app production-batch authentication flow should use Supabase Auth with invite-only operator accounts and email-plus-password sign-in.
- The operator UI should not expose self-service sign-up for production batch access.
- Operator sessions should remain valid for two weeks before requiring re-authentication. This should be implemented as a Supabase Auth session timebox, not by extending short-lived access-token JWTs or by adding a parallel Vercel/app session.
- Shared batch API requests should carry the browser's authenticated session token, and server routes should verify that token before loading or saving shared production data.
- Server-side shared batch authorization should resolve the signed-in operator's workspace membership and populate request auth context from verified identity rather than trusting browser-supplied workspace ids directly.
- On startup, the app should load the current production batch, order items, designs, presets, and size guides from Supabase Postgres. Browser local storage must not be used as a source of truth for production data.
- While the app is initially loading shared production data, the production workspace should show an immediate visual loading state, such as skeleton placeholders, so operators can tell Supabase data is still being fetched.
- The browser must not silently prefer stale local batch data over newer shared hosted batch data.
- Ordinary local text and layout edits must not publish to Supabase until the operator explicitly clicks `Save` or `Save & Next`.
- After a shared-batch revision conflict, the operator workflow should present only two paths: save again from the current editor state to overwrite the shared version, or reload the shared version and discard the preserved local draft.
- If required Supabase batch configuration is missing, the app should show a clear blocked configuration error state instead of silently falling back to local-only persistence.
- If no valid authenticated shared-batch session is present, the app should show an operator sign-in state instead of attempting anonymous batch access or local-only fallback.
- When a shared batch session is active, the app should provide a visible operator `Logout` action so the current browser can end its Supabase session.
- If a previously valid authenticated shared-batch session expires or is revoked, shared autosave should pause and the app should require sign-in again before shared writes resume.
- Batch persistence should use first-class shared records for workspaces, production batches, batch items, order items, designs, and design lines so collaboration and audit behavior can evolve cleanly.
- Production data must be stored relationally in Supabase Postgres rather than in browser local storage or JSON snapshot blobs.
- The durable business object is an `order_item`. Each order item has one current `design` that stores its badge-reel artwork/layout state.
- Operators should create a `production_batch` from a subset of order items, produce that batch, and then move on to a new batch.
- A production batch should contain order items through `batch_items` so an order item can appear in later remake, rework, replacement, or test batches without losing its original order-item history.
- The app should provide a top-level left navigation item named `Orders` for browsing saved database orders outside the active production batch.
- The `Orders` workspace should show only open orders and order items by default.
- The `Orders` workspace should use a calm production layout with an orders column and a selected-order items column.
- The first `Orders` workspace column should show one row per Etsy order, grouped by order number where available.
- Each order row on the `Orders` workspace should include a checkbox so operators can select orders for bulk actions.
- The orders column should include an ellipsis menu with actions to add checked orders to the active production batch, skip checked orders, and reopen checked skipped orders.
- Orders workspace ellipsis menus should stay compact and content-sized rather than using a fixed wide popover when the action labels are short.
- Clicking an order row in the `Orders` workspace should show one card for each order item in that order that matches the active Orders status filter.
- Each order item card on the `Orders` workspace should include the saved design when available.
- Each order item card on the `Orders` workspace should include an ellipsis menu with actions for `Copy Design` and `Add to Production Batch`.
- `Copy Design` from the `Orders` workspace should copy the saved design output when export-ready geometry is available and otherwise clearly report that the design must be completed before copying.
- `Add to Production Batch` from the `Orders` workspace should add the order item to the active production batch through `batch_items` without duplicating an existing active batch membership.
- Pasting/importing Etsy clipboard data from the `Production Batch` workspace should create or update the imported order items and add the imported items to the active production batch.
- Pasting/importing Etsy clipboard data from the `Orders` workspace should create or update the imported order items in the workspace order list without adding them to the active production batch.
- Pasting/importing Etsy clipboard data from either the `Production Batch` workspace or the `Orders` workspace should immediately write the imported order items and their initial designs to Supabase Postgres before reporting success.
- Presets and size guides must be stored in Supabase Postgres and shared across environments for the authenticated workspace.
- Presets should be stored as relational preset records plus line-rule records rather than one browser-local or remote JSON snapshot.
- Size guides should be stored as relational size-guide records rather than inside a preset snapshot blob.
- Updating a size guide's dimensions, minimum rectangle, circle diameter, or derived name must update every preset and design that references that guide by id; designs should not keep rendering stale guide geometry from cached layout data.
- Reading, saving and deleting presets and size guides requires a signed-in workspace operator (December 29, 2026). If the saved presets never loaded, saving presets is refused so the bundled ones can't overwrite them.
- `Delete Guide` removes the size guide from the database. If the delete fails, the guide returns to the list and the editor says why.
- Deleting a size guide that is still referenced by presets or designs should either be blocked with a clear operator-facing message or explicitly reassign those references to another guide before the size-guide row is removed.
- Storage and API contracts should use batch/order-item terminology directly; legacy batch-shaped snapshot contracts should be removed even when that requires recreating presets, size guides, or in-progress batch data from scratch.
- The app should support saving the current production batch to Supabase so the current batch can be restored on another browser.
- Persisted batch-item data should include enough information to restore the batch, the selected design, imported Etsy metadata, current text, current per-line settings, backing border, weld toggle, and saved/exported status after refresh.
- Persisted design data must include the completion state metadata needed to restore a saved design as complete in another browser, including its saved settings signature, completed settings signature, cached analyzed build, previous completed build when relevant, and face-analysis badge state.
- Persisted shared-batch data should also include batch identity, batch membership in a workspace, `updatedAt`, `updatedBy`, and a revision or version field for each design so stale writes can be detected.
- Shared batch editing should support one person creating a batch and another person opening and continuing that same batch later.
- The collaboration model should support multiple authorized users in the future, but the first version may use lightweight edit ownership, presence, or stale-write detection instead of full simultaneous freeform co-editing.
- The UI should show enough shared-state context for operators to avoid accidental overwrites, including at minimum who last updated a design and when.
- Remote pre-production testing should support a Vercel preview deployment paired with a non-production Supabase environment such as a Supabase preview branch or staging project.
- The repository should keep Supabase schema changes in versioned migration files so preview branches and future production promotions can reproduce the production batch backend reliably.
- App startup and database test workflows should support explicit `local` and `remote` Supabase modes so operators and agents can choose the target environment without relying on implicit `.env.local` or shell-state detection.
- Local database-backed development and integration testing should use the Supabase CLI local stack, including local Postgres built from `supabase/migrations` and seeded through `supabase/seed.sql`, so tests do not require a hosted Supabase test project.
- Local Supabase seed data should include the primary workspace and active production batch needed by production-batch flows, while auth users and workspace memberships may be created explicitly for each local testing scenario.
- Database integration tests should live in a separate test lane from ordinary mocked unit tests, reset local Supabase from committed migrations and seed data before running, and cover persistence behavior that depends on real Postgres constraints, Supabase query behavior, or seeded schema shape.
- Remote database integration tests should be an explicit opt-in workflow and must not reset a remote database as part of the ordinary test command.
- In the selected-order editor, show the imported Etsy color as a read-only label directly below the `Design Text` field whenever imported color metadata is available.
- In the selected-order editor, show the imported Etsy quantity as a read-only label directly below the `Color` label whenever imported quantity metadata is available.
- If the imported color name contains the word `White`, highlight that displayed color name in the editor.
- The app should provide a batch action to delete a single design without affecting the rest of the current batch.
- The app should provide a `Complete Production Batch` action when the operator is ready to finish the current batch and remove it from the active production batch view.
- Completing a batch should hide all current batch items from the active design queue after refresh while preserving the underlying hosted order-item and design records in Supabase for later retrieval.
- Completed order items should use `order_items.status = 'complete'`; open order items should use `order_items.status = 'open'`.
- In the selected-order editor, when imported listing title and 75 by 75 image data are available, show the listing title above the listing image and place both above the main text-entry controls.
- SVG export for both a single design and a batch should lay out each exported instance in four fixed columns: a mirrored version of the design without the backing border, the design without the backing border, a mirrored version of the backing border, and the imported color label.
- In batch export SVG output, each order's design and backing paths should appear below the previous order's paths in a single vertically stacked file.
- In batch export SVG output, each design should start about `2.03 inches` below the top of the previous design so stacked exports use a tighter, more consistent vertical pitch.
- In batch export SVG output, each order's text path should be grouped separately from its backing path so the name can be selected as one group without including the backing border.
- Copied and exported SVG output should emit each design instance as separate top-level selectable objects: one mirrored grouped design object, one grouped design object, one mirrored backing-border path object, and one color-label text object when color metadata is present.
- Batch export SVG output should lay those objects out in fixed-width mirrored-design, design, mirrored-backing-border, and color columns, with each object horizontally and vertically centered in its row/column position.
- Exception: when the imported color is a pattern (trimmed color name starting with `Pattern`, case-insensitive, such as `Pattern: Leopard`), the backing-border column, including any fixed-design backing borders, should export the backing border unmirrored (not flipped horizontally), because patterned acrylic has a printed face. The mirrored design column is unchanged.
- Production Batch `Export All Designs` and `Copy All Designs` should order exported design instances by color group: solid colors first, glitter second, mirror third, pattern colors (trimmed imported color name starting with `Pattern`, case-insensitive, such as `Pattern: Leopard`) fourth, and blank or missing colors last. Pattern classification takes precedence over glitter and mirror. Detect glitter and mirror case-insensitively anywhere in the trimmed imported color name; otherwise treat nonblank colors as solid. If a name contains both glitter and mirror, classify it as glitter. Within each group, sort alphabetically by trimmed, case-insensitive, human-friendly imported color name, with equal-color instances retaining their current queue order; the visible and persisted production batch order must not change.
- In `Export All Designs` and `Copy All Designs`, a design whose resolved text color is not `White` (case-insensitive) takes two rows. The border row stays under the backing color with both name columns empty. The name row puts the name, with its top-layer artwork, in the backing-border column under the text color. The name columns therefore hold only white names. Name rows use the same color-group ordering and come after the borders of the same color. Adhesive backing paper goes on the acrylic before cutting names, so names that need `ADHESIVE` are a separate group placed right after the rest of their color. Each group's label counts only its own pieces: `Navy Blue x4` for the borders and names without adhesive, then `Navy Blue x2` / `ADHESIVE`. A name is mirrored like the borders, except when its color is a pattern. `ADHESIVE` is needed only when the backing border is a pattern color (its name starts with `Pattern`), whatever the name's color is; in every export the text color alone never adds it. On these two rows it appears only on the name row, as a second line of the color label under the color and count, not in the notes column. White names on a pattern border keep `ADHESIVE` in the notes column. The `Text Color` note appears on neither row, because the name row's color label shows it. `NOT WELDED` and `CHECK FONT` appear on both rows, and all other notes only on the border row. No note identifies the name row. A design with nothing on its top layer keeps one row. Single-design export and copy keep one row.
- The app sends files to LightBurn on the operator's computer through a local helper program (`tools/lightburn_helper`, a Windows app that shows only an icon by the clock, called from `src/lightburn-helper.js`), because LightBurn's API does not accept calls from web pages. The helper listens on localhost only, accepts requests only from the app's own address, asks LightBurn only for permission to upload files and read import results, and stores that permission encrypted for the Windows user. Neither the app nor the helper can start the laser. The app must say so when LightBurn received the file but did not confirm the import. Neither one sets speed, power or other cut settings: they pass only the layer colors, and the material library in LightBurn, which is linked to those colors, supplies the settings.
- `Get LightBurn Helper` in the Production Batch tools menu downloads the helper's installer (`public/downloads/LightBurn-Helper-Setup.exe`, built by `tools/lightburn_helper/build_installer.sh`; rebuild and commit it when the helper changes). It installs for the current Windows user without administrator rights and offers to start the helper with Windows.
- The Production Batch quick actions start with `Send to LightBurn`, left of `Copy All Designs`. It makes one LightBurn project (`.lbrn2`) for the whole batch, ready to cut, and opens it through the local helper in place of the open project, after a confirmation. If the helper or LightBurn can't take the file, the app downloads it and says how to open it by hand, and offers the helper's installer when it couldn't reach the helper. It needs every design saved, and marks them exported like `Export All Designs`, which stays unchanged, as does `Copy All Designs`. Rules for the project:
  - One page per acrylic color, in the batch export's color order. White names come first on a `White` page, shared with white borders. Names in another color share a page with the borders of that color. Quantity repeats a piece.
  - Pieces are face up and not mirrored. Names that need adhesive (their border is a pattern color) are the exception: they are mirrored, on a page of their own right after their color, named like `White ADHESIVE`.
  - A sheet is 19 inches wide by 12 inches from top to bottom, at the top right corner of the page. Every edge keeps a 5 mm margin because real sheets vary, and pieces are 3 mm apart (assumptions). Pieces fill a column from top to bottom, then the next column to the left. What does not fit goes on another page of the same color, such as `Black 2`. A piece larger than a sheet gets its own page and a project note.
  - Layer colors follow the material: glitter is blue (layer 01), white is yellow (04), and other solid, mirror and pattern colors are black (00). Pattern takes precedence, then glitter, mirror, white. Each layer only links to its entry in the operator's LightBurn material library (`Cut Glitter`, `Cut Detailed`, `Cut Solid`). The file never holds speed, power or other cut settings.
  - Each border shows its name on top in red (layer 02, fill) as a gluing guide. That layer's output is off.
  - Borders around fixed artwork are joined with the rest of the border where they overlap, so the laser does not cut through it.
  - Notes for the operator (`Keychain`, `NOT WELDED`, `CHECK BACKING`, `CHECK FONT` and custom notes) go in the LightBurn project notes with the order number, and LightBurn is asked to show them when the project opens.
  - If fixed artwork can't be loaded, no file is made and the error names the design.
- The exported backing layer should be an actual outline path for LightBurn, not only a filled shape or SVG stroke effect. The path can be imported and manually assigned to a LightBurn cut layer.
- Exported face-layer paths should also be welded/unioned so overlapping letters do not create internal cut lines.
- Exported cut paths should be smooth enough for laser production and should avoid visibly pixelated/stair-stepped contours.
- Exported cut paths should also avoid excessive vertex counts by applying conservative path simplification that reduces tiny traced stair-steps without materially changing the underlying outline shape.
- Layout analysis and export should not fail when a batched text token contains more than one Unicode code point; when direct outline lookup cannot represent a token, the export pipeline should fall back to traced token geometry instead of crashing the design row.

## Later-Phase Workflow Enhancements

Future-facing product ideas and optional later-phase workflow enhancements are tracked in [future-features.md](/C:/Users/Mark/.codex/worktrees/42f4/thankfulforyou/docs/future-features.md:1).

## Etsy-To-Amazon Listing Creation (Discovery)

Requested on 2026-09-15. The preparation-workspace design and implementation are approved; live Amazon validation and submission remain dependent on seller credentials.

Implemented preparation milestone (2026-09-15): saved workspace-scoped drafts, owned Etsy imports with private original images, editable copy and exactly five bullet fields, USD 19.99 starting price, main-photo suggestion, gallery selection/approval, replacement uploads, and optional copy and image-edit adapters. Conflicting revisions are rejected; imports and provider operations have persisted claims. Amazon writes remain disabled. Local verification uses controlled marketplace/provider responses and does not establish live image quality or marketplace acceptance.

- Connect the app to Amazon Seller Central through the Selling Partner API (SP-API).
- Inspect a selected Etsy listing and download its listing images.
- Prepare a white-background main product image for Amazon.
- Write Amazon product copy, including five bullet points.
- Create a draft Amazon listing and submit its images.

Confirmed first-phase decisions:

- Development should proceed while Amazon developer approval and credentials are pending. Preparation and saved review drafts must remain usable without Amazon access; real Amazon validation and submission remain unavailable until connected and verified.
- This integration is exclusively for the business's own seller account on Amazon.com US.
- The operator will obtain SP-API developer access and configure credentials in an appropriate secure location.
- Sandbox access was configured and verified on 2026-09-15: Login with Amazon authentication and a read-only static-sandbox call succeeded. This does not enable production listing writes or establish seller/category eligibility.
- Create the result in Amazon as an inactive listing so the operator can review and complete it in Seller Central. Automatic activation is outside the first-phase scope.
- Each Etsy listing maps to one Amazon listing with no parent/child variations. Product choices are handled through Amazon Custom customizations.
- The operator will apply existing customization templates manually in Seller Central for the first phase; automated customization setup can be discussed later.
- The app must automatically choose a proposed main photo and remove its background. Before submission, show the proposed images for operator approval or rejection.
- Amazon pricing is independent of Etsy pricing and uses one common topper-only base price across listings, initially USD 19.99. Each badge-reel type adds a surcharge through the manually applied Amazon customization template; the app must not create variants for reel types or infer those surcharges from Etsy. The operator may revise the base default later. Price configuration must not accidentally activate a listing intended to remain inactive.
- The operator reports no brand and confirms using an existing product-ID (GTIN) exemption rather than UPC barcodes. The expected category is badge reels, subject to confirmation against the actual Amazon product type. Verify that the exemption applies to the selected category and accepted Amazon brand value; do not infer the brand value from the absence of a brand.
- The operator supplied a matched reference pair: [Etsy listing 4357670739](https://www.etsy.com/listing/4357670739/custom-badge-reel-custom-badge-reel-for) and [Amazon ASIN B0H5TJYK3D](https://www.amazon.com/dp/B0H5TJYK3D). These are research references, not authorization to modify or duplicate the existing Amazon listing.

Reference-pair observations (public pages inspected on 2026-09-15; observations are not universal product defaults):

- Amazon displays brand `Generic`, material `Acrylic`, quantity one, and a browse path ending in `Identification Badges & Supplies > Badge Holders`. Confirm the actual SP-API product type separately; a browse category is not a product-type identifier. The `Custom` store byline is distinct from the displayed brand.
- Etsy presents ten gallery thumbnails, seven reel/topper choices, and 38 color choices. Amazon summarizes 38 colors and three text inputs. These fit the operator's stated customization-based model rather than parent/child variations.
- Etsy's main image shows the blue-and-white three-line sample on a wood background with plant decoration. Amazon's main image shows a corresponding sample on white, including the transparent strap and metal snap. Background removal must preserve product lettering and transparent hardware; visual comparison alone does not establish how the existing Amazon image was made.
- Amazon's five bullets cover personalization, attachment choices, everyday uses, gifting, and wearing/scanning convenience. Its gallery also includes secondary product examples with their original scene backgrounds. This is a candidate copy/gallery structure, pending operator approval.
- Etsy explicitly distinguishes topper-only purchases from complete reels. It also shows a three-inch structured length while the description gives dimensions of 2.5 by 2 inches. These may measure different things; flag the ambiguity rather than silently choosing a dimension for Amazon copy.
- The inspected Amazon offer displays USD 14.99, but the operator-confirmed initial default for the new feature remains USD 19.99 for topper only, before the customization template's badge-reel surcharges.
- The reference Amazon `Customize now` panel was inspected directly: topper only has no added charge; swivel alligator clip and belt clip each add USD 3.00; MRI Safe and lanyard each add USD 5.00; heavy-duty metal belt clip and heavy-duty carabiner each add USD 10.00. These are observed reference-template values, not automatically adopted defaults or API-managed pricing requirements.
- That reference customization panel has 38 color choices, a font dropdown showing only Candlepin, and three text-line inputs displaying an eight-character limit each. Treat those limits and font choices as template-specific, not universal constraints for generated listings or the production geometry editor.

Discovery findings and proposed assumptions, pending operator confirmation:

- Reuse the existing Etsy connection and listing/image retrieval client; evaluate additional read scopes for inventory, variations, and non-public listings. Current authorization requests only `transactions_r shops_r listings_r`.
- Amazon publishing needs a separate SP-API connection; the current ShipStation-backed Amazon order importer does not provide listing publication access.
- Proposed initial workflow: one listing at a time with editable copy and image review before submission. Batch conversion and ongoing synchronization remain undecided.
- Implement the confirmed inactive-listing outcome using verified account/category behavior. Amazon documents `LISTING_PRODUCT_ONLY` for creating inactive items without sales terms; `VALIDATION_PREVIEW` does not persist a listing. A Seller Central UI draft is a distinct state and is not required by the confirmed outcome.
- Amazon Custom configuration is a separate feasibility constraint. Amazon's API team stated on 2026-04-20 that customization configuration is not supported through the API; plan for a Seller Central handoff unless supported capabilities change.
- Proposed image treatment: preserve the photographed product, lettering, colors, hardware, and proportions while removing the background. Retain originals and reviewed derivatives. Generation provider, cost limits, and handling of unusable source photos remain undecided.
- Proposed copy treatment: derive claims from listing data and operator-confirmed product facts; flag missing facts instead of inventing them.
- Remaining decisions include actual seller authorization, accepted brand/product-type values and applicability of the confirmed product-ID exemption, SKU conventions, copy style and reusable product facts, fulfillment/handling/shipping defaults where needed, and expected volume. Determine whether the common price is retained in the app for manual completion or submitted through a verified inactive-offer workflow.
- Determine Amazon's required attributes and image slots from the seller/marketplace/product-type schema. Host submitted images at URLs Amazon can retrieve and track asynchronous processing issues; request acceptance alone does not establish listing or image completion.

Research sources checked on 2026-09-15:

- [Amazon listing workflows, inactive product-only listings, and validation](https://developer-docs.amazon/sp-api/docs/building-listings-management-workflows-guide)
- [Amazon image submission and supported image variants](https://developer-docs.amazon/sp-api/lang-en_EN/docs/submit-media)
- [Amazon listing creation prerequisites](https://developer-docs.amazon/sp-api/docs/create-a-listing)
- [Amazon API team response on Custom configuration](https://github.com/amzn/selling-partner-api-models/discussions/5181)
- [Amazon Custom workflow](https://sell.amazon.com/programs/custom)
- [Amazon product photography guidance](https://sell.amazon.com/blog/product-photos)
- [Etsy API reference](https://developer.etsy.com/documentation/reference/)

## Current Assumptions And Pending Decisions

- The first production export target is SVG for LightBurn-oriented laser workflows.
- The current shop connection to the OmTech Polar is USB, not Ethernet.
- The first production font formats are OTF and TTF, matching the currently available Candlepin, Skywalk, and Somekind assets.
- The current production workflow is manual-control-first. Operators must be able to adjust letter bridge, line bridge, per-line font, horizontal offset, text height, and backing border directly.
- Operators will sometimes need to increase a line's apparent height without increasing its width. Treat that as a per-line geometry setting rather than a preview-only effect so preview, analysis, and SVG export stay aligned.
- The current implementation target is global and per-line controls rather than per-character-pair tuning.
- Preset configuration should be maintainable by editing data files with a well-defined schema rather than updating multiple hardcoded branches.
- Multi-line layouts should support intentional contact between lines, and for Candlepin layouts each lower line should slide upward until the visible outlines reach the configured line-bridge target.
- The backing layer should be generated automatically as an offset silhouette in the production tool rather than remaining a preview-only approximation.
- The active maximum guide box defines the text fitting target, not the total finished backing size limit. The current default maximum guide box is 2.2 inches by 1.5 inches.
- The active minimum guide box is a visual/design constraint for the selected size guide and should be shown in preview alongside the maximum guide box.
- A production-safe minimum bridge width for 1/8 inch acrylic still needs explicit shop confirmation. Until confirmed otherwise, use 0.5 mm as the working default bridge target for Candlepin letter and line connections.
- If direct Ruida support is pursued, prefer USB as the first transport path for this shop because the machine is currently USB-connected and because the current production workflow does not need to depend on Ruida Ethernet/UDP behavior.
- The initial hosted deployment target is Vercel.
- Vercel Deployment Protection may remain enabled as an outer deployment guard, but it must not substitute for in-app operator authentication on production batch routes.
- The first shared-backend bootstrap may seed one primary workspace and one primary batch so the first invited operator membership has an immediately usable shared batch to open.
- A production deployment must include the real production font assets used for preview, analysis, and export. A deployment flow that omits those font files is not production-ready.
- The production font assets are allowed to be included in the deployed app and served from the deployed `public/fonts` path.
- Production deployment must preserve the geometry analysis and SVG export pipeline in a way that remains deterministic between local use and hosted use.
- If the hosted runtime cannot reliably execute the current Python-based geometry pipeline with its required dependencies, the deployment plan must move that pipeline to a supported service or rewrite it into a Vercel-supported runtime before launch.

## Deployment Readiness

- Treat the client editor, font assets, geometry analysis endpoint, and SVG export endpoint as one production system. Deployment is only ready when all four work together in the hosted environment.
- Hosted preview must load the production fonts successfully so layout decisions match the real manufacturing fonts.
- Hosted analysis and export must run against the same production font files used by the preview so connectedness checks and exported paths stay trustworthy.
- The initial Vercel deployment shape is static frontend assets served from a `dist` build output plus Python API functions for `/api/layout-analyze` and `/api/export-svg`.
- The Vercel Python runtime should be aligned explicitly with Python 3.14 unless Vercel project settings support selecting an older Python runtime reliably.
- The Python runtime compatibility range should be declared in both `.python-version` and `pyproject.toml` because Vercel's current Python builder uses `uv` during dependency installation.
- The Vercel Python function dependency set should stay small enough for serverless bundle limits. The current geometry pipeline depends on `fonttools`, `Pillow`, and `pyclipper` for vector polygon offsets; connectedness and hole filling should avoid heavyweight numeric packages unless the geometry service moves off Vercel Functions.
- Vercel Python functions cannot assume CDN/static font assets are present on the function filesystem. If bundled font lookup fails, the geometry pipeline should fetch the same deployed `/public/fonts/...` asset from the request host and cache it in temporary function storage so hosted analysis and SVG export still use the production fonts.
- When Vercel Deployment Protection is enabled, hosted analysis and export must preserve the request's protection context for any internal font asset fetches so the geometry pipeline does not fail with protected-preview 401 responses.
- Deployment configuration should explicitly define the production install, build, and runtime behavior instead of relying on local-only defaults.
- Production should have a smoke-test flow that verifies font loading, batch persistence, save-triggered analysis, and SVG export in the hosted environment before operators rely on it for Etsy batches.
- Before processing real Etsy order data in production, the hosted app should require in-app authenticated operator access for production batch features.
- For the current internal production rollout, enable in-app operator authentication before processing real Etsy order data, and keep Vercel Deployment Protection enabled if it remains operationally helpful.
- Automated checks against a protected Vercel preview should use Vercel Protection Bypass for Automation so smoke tests can keep Deployment Protection enabled while still exercising the hosted UI and API routes.
- Local development and browser automation should share one deterministic per-worktree port-resolution helper so multiple git worktrees can run in parallel without port collisions or hardcoded test URLs drifting from the local server.
- Each worktree should persist its assigned local app server port in `.local/dev-server.json` and reuse that port every time the server is started in that worktree, unless an operator explicitly overrides `PORT`.
- Local server stop tooling must only stop the server for the active worktree. It should use the active worktree's recorded `.local/dev-server.json` PID and port, validate that the target process belongs to that worktree's `tools/dev_server.mjs`, and must not kill all dev server processes across worktrees.
- Local Supabase development should use a generated, git-ignored Supabase workdir per git worktree so parallel worktrees get isolated local Postgres databases, Auth users, Storage objects, API ports, Studio ports, and Docker resources without rewriting the tracked canonical `supabase/config.toml`.
- Worktree-local Supabase preparation should be repeatable through `npm run prepare:local`, which generates the per-worktree Supabase workdir, starts the isolated stack, resets schema and seed data, initializes the local test operator/workspace/batch, and prints the resolved local Supabase env.
- Local server startup output and Codex server-start responses should include the app server URL, the test operator login, the test operator password, and the local Supabase Studio URL for the active worktree.
- In the current Windows Codex worktree environment, local server launch workflow should prefer a foreground or otherwise persistent terminal session over a detached hidden process, because detached launches may exit early and break browser connectivity.
- Local app startup and initialization guidance should be documented as an explicit checklist so Codex can start `npm run start:local`, use the printed app URL, verify HTTP connectivity, open the built-in Codex browser, sign in with the seeded test operator, run local initialization, and verify `/api/batch-session` without improvising.
- When the operator asks Codex to `finish this worktree`, Codex should treat that as the standard post-feature workflow: merge latest `main` into the current worktree and resolve conflicts, run appropriate verification, commit the worktree changes to the current feature branch, identify and apply any additive checked-in migrations still needed by the production database, verify production migration history or schema, merge that feature branch into `main`, and push `main`. Required migrations should be applied before dependent code is pushed; destructive migrations still require separate explicit confirmation.

## Open Questions

- What named size guides should ship first, and what minimum and maximum rectangle dimensions should each guide use?
- Should the minimum rectangle be advisory-only in preview, or should the tool warn when the finished text/backing silhouette is smaller than the minimum rectangle?
- Beyond the active text guide area, what maximum finished badge reel face plate dimensions should the tool enforce?
- What minimum stroke/bridge width is safe for 1/8 inch acrylic after shop validation?
- Do Skywalk and Somekind need different default bridge or scaling presets than Candlepin?
- What additional export conventions, if any, are needed for the exact LightBurn import workflow used in production?
- What exact listing ID to preset mappings should the first import implementation ship with?

## Design Direction

The website should be a practical production tool rather than a marketing site. In the current production phase it should prioritize:

- Fast order entry.
- Batch order workflow for Etsy sessions.
- Clear preview of cut layers.
- Reliable geometry checks.
- Simple controls for adjusting overlap, line spacing, horizontal positioning, scale, and per-line font choice.
- Export-ready output for production use.
- A two-pane master-detail layout, with order navigation on the left and the selected order editor on the right.
- Shared production workspace selector rows should use the same row-selection style across `Production Batch`, `Orders`, `Presets`, `Fonts`, and `Size Guides`.
- Shared production workspace selector lists should use 10px vertical spacing between rows.
- Shared production workspace selector rows should use a 1px neutral border, 4px transparent left rail, 12px radius, white resting background, and transparent inner selection controls so rows do not read as nested cards.
- Inactive shared production workspace selector rows should hover with `#f4fbfa` background, `#dbeceb` border, and `#00807c` left rail.
- Selected shared production workspace selector rows should use `#eaf7f6` background, `#cce4e2` border, and `#00807c` left rail.
- On a standard 1920 by 1080 production monitor, the selected-order editor must keep the preview meaningfully visible while also keeping the first two line-control groups available without hiding the preview below the fold.
- The order card above the preview must stay compact at 1920 by 1080: Color, Text Color, and Quantity must never be covered by `Design Text`. When the card is too narrow for one row, `Design Text` and `Notes` move together to their own row beneath the order details.
- A font tag shows the customer's font name; the workspace font it maps to appears on hover, and is spelled out only when the font is unmapped or archived.
- Until the operator zooms the preview, it must automatically shrink so the size guide, its dimension labels, and the backing border fit the preview area, and refit when that area changes size. A zoom chosen by the operator is kept.
- On desktop, the left batch panel should use roughly the leftmost quarter of the screen instead of the previous narrow column, so batch rows can show more order context without taking over the editor workspace.
- The left batch panel should keep only `Complete` and `In Progress` summary counters visible in the main panel; `Not Started` does not need a visible counter in the desktop layout.
- Batch actions should move behind a compact batch-tools affordance beside the `Production Batch` title instead of occupying a permanent full-width button block above the list.
- The batch-tools menu should include a `View Color Counts` action that opens an in-app popup summarizing the entire batchd batch's imported colors in a table, using imported quantity when available and otherwise counting each batched design as one.
- After `Import Clipboard` runs, its status message should appear as a floating toast instead of only inside the batch-tools popup.
- All lightweight workflow alerts, confirmations, warnings, and errors should use a floating toast pattern so they do not insert cards into the editor layout or shift the page.
- Layout-control copy and paste feedback should use that same floating toast pattern instead of introducing a separate notification style.
- Future lightweight workflow confirmations and warnings of this kind should reuse the same floating toast technique so batch actions, copy/paste actions, save confirmations, and similar operator feedback stay visually consistent.
- Production batch stale-design conflicts and shared-sync warnings should use the same floating toast pattern. A stale-design alert should only show for the affected batch row and should say `A newer version of this design has been saved.` with a `Load Latest Design` action. The editor should not show a persistent production-batch status card just to say the batch is connected.
- Once a stale-design conflict is detected, the app must not send any further production-batch saves, including background autosaves caused by row selection, until the operator clicks `Load Latest Design` or otherwise reloads the latest production batch state.
- Under the selected-order header action row on desktop, the content area should split into two main columns.
- The left editor column should contain the imported listing details, imported color and quantity, the `Design Text` field, and the preview with connectedness status.
- In the selected-order editor, the `Design Text` title and textarea should use slightly larger type than the surrounding compact controls so entered personalization is easier to read while editing.
- `Uppercase` is a preset setting (changed 2026-12-01; it was first a per-design checkbox under `Design Text`). When on, the design text is rendered in all uppercase for the preview, connectedness analysis, and exported geometry. The operator's typed text is always saved unchanged.
- The preset stores the default in `presets.uppercase_text` (default off) and the preset editor's `Global Defaults` card shows an `Uppercase` checkbox below `Weld Exported Design`. Saving a layout as a new preset or overwriting a preset captures the current value.
- In the selected-design editor, the `Uppercase` checkbox sits in the `Global Settings` card directly after `Notch fill`. It starts from the preset's value, can be overridden per design, is saved with the design (`designs.uppercase_text`), resets to the preset's value when the preset is changed or reloaded, and is included in Copy/Paste Layout.
- A design with no saved uppercase value (`designs.uppercase_text` is null, such as a freshly imported order) follows its preset's default. Turning uppercase on or off changes the design's settings signature, so the design must be re-analyzed on Save.
- The right editor column should begin with the `Preset` card, and `Copy Layout` plus `Paste Layout` should live in that card's ellipses menu rather than a separate utility row.
- The selected-order editor should split preset selection and global layout settings into two separate cards titled `Preset` and `Global Settings`.
- The `Preset` card should contain the preset dropdown, while its ellipses menu should contain `Copy Layout`, `Paste Layout`, `Save as New Preset`, `Overwrite`, `Assign Preset to Listing`, and `Reload preset`.
- The `Preset` card ellipsis menu should include `Insert Fixed Design`.
- Clicking `Insert Fixed Design` should open an in-app fixed design picker popup.
- The fixed design picker popup should show searchable saved fixed design rows, a selected-design SVG preview, version/default metadata, and `Cancel` plus `Insert Fixed Design` actions.
- Inserting a fixed design should add a fixed SVG item to the selected design's ordered line/control list.
- Fixed SVG items should be usable in conjunction with normal text lines in one badge reel design.
- A fixed SVG item should render as its own control card titled `Fixed Design: <NAME>`.
- A fixed SVG item control card should expose `Vertical Size`, `Horizontal Offset`, and `Vertical Offset From Center`.
- The fixed SVG `Vertical Size` control should mean the fixed artwork's vertical rendered size in millimeters; width should scale proportionally from the SVG aspect ratio.
- Fixed SVG items should not show text-line controls such as Font, Letter Bridge, Line Bridge, Text Height, Horizontal Stretch, Vertical Stretch, or Lock Text Height.
- Fixed SVG items do not have to follow the active size guide. The sizing guide remains independent and applies to text fitting rather than constraining the fixed SVG artwork.
- Fixed SVG item size and offsets should use explicit physical units, with offsets measured from the design center.
- Fixed SVG items should have a `Layer` dropdown, in both the selected-order editor and the `Presets` workspace, with three choices: `Top layer` (default), `Top layer + backing border`, and `Backing border`. It replaces the former `Backing Border` checkbox; designs and presets that had the checkbox enabled load as `Top layer + backing border`.
- The `Layer` choice persists in saved designs, presets, imports, and copied layout controls, and participates in render/cache signatures. It is stored as two settings: the artwork's acrylic layer (`top` or `backing`, stored in `design_lines.fixed_svg_layer`) and, for top-layer artwork only, whether an offset backing outline is traced around it (`fixed_svg_backing_border`).
- `Top layer` cuts the artwork with the raised text layer. `Top layer + backing border` also adds an offset backing-layer border around the artwork.
- `Backing border` cuts the artwork as part of the backing layer instead of the top layer: export omits it from the design and mirrored-design columns and unions its solid silhouette into the backing border silhouette, so overlapping artwork and backing become one piece. Holes in the artwork itself, such as a keychain ring hole, stay open in both the preview and the export unless other backing covers them; gaps that only form between the artwork and the rest of the backing are filled. Outline-only artwork is filled as compound contours, so a hole stored as its own path stays open; already-filled artwork keeps its fill rules. Curves drawn with SVG arc commands must export at their true shape and size, matching the preview. No extra offset border is added around backing-layer artwork.
- When backing-layer artwork does not touch the rest of the backing, export keeps it as a separate backing piece and adds a two-line `CHECK BACKING` / `<N> pieces` important note for that design, kept short enough to fit inside the batch export notes column.
- The preview should draw backing-layer artwork filled in the backing color, with its own holes open, beneath the raised text layer.
- When a design has backing-layer artwork, the preview should draw its top-layer artwork filled white, like the raised text, so outline-only artwork reads as white acrylic over the backing. Top-layer artwork in a design without backing-layer artwork or its own backing border keeps its original outline.
- When a fixed SVG item uses `Top layer + backing border`, its backing layer should remain red while all visible fixed artwork, including fills and outline strokes, renders white in the preview to match the raised text layer. With `Top layer`, the preview should preserve the fixed artwork's authored colors.
- The white fixed-artwork preview must preserve the SVG's complete group and shape transform hierarchy and inherited fill rules, including saved origin-normalization transforms; choosing `Top layer + backing border` must not shift, clip, or omit artwork or letter counters.
- Outline-only fixed SVG paths must be filled as compound contours in the backing preview so separately stored holes and same-direction counters remain open; already-filled artwork must retain its fill rules and overlapping shapes.
- Fixed SVG artwork should participate in preview and export output while preserving clean vector paths suitable for laser cutting.
- `Copy This Design` and `Export This Design` should include inline fixed SVG vector markup in export requests so fixed artwork is exported even when the server cannot fetch the stored asset URL directly.
- Copying and pasting layout controls should include fixed SVG items and their size/offset settings, but must not copy fixed-design library metadata, uploaded SVG files, order text, quantity, buyer metadata, listing metadata, completion state, saved export data, or cached analysis results.
- Saving or overwriting a preset from the selected-order editor should preserve fixed SVG items and their settings, including fixed design identity, version, SVG size, horizontal offset, and vertical offset, while continuing to preserve any entered text-line settings in the same preset.
- Applying a preset that contains fixed SVG items should restore those fixed SVG items alongside whatever text lines are generated from the current order text.
- The `Presets` workspace should show and edit fixed SVG items saved on the selected preset, including their fixed design names, versions, SVG size, and horizontal/vertical offsets.
- Fixed SVG items in the `Presets` workspace should render as independent cards, not grouped together inside a parent card.
- Saving a production-batch design should not fail when the design references a preset id that is missing from the shared preset table; the concrete saved text-line and fixed-design settings should still be persisted.
- Orders with fixed SVG items but blank design text should still be considered renderable designs for previewing and saving.
- The preset dropdown label in the `Preset` card should read `Preset Name`.
- The `Preset` card should include a `Reload preset` button at the bottom that reapplies the currently selected preset and overwrites all current layout settings for the active design with that preset's current values.
- The `Global Settings` card should contain `Weld Exported Design`, `Size Guide`, global `Horizontal Stretch`, global `Vertical Stretch`, `Backing Border`, the temporary `Notch fill` checkbox, and the `Uppercase` checkbox, followed by the per-line controls for `Line 1`, `Line 2`, and any additional lines.
- The selected-order editor should also provide an `Assign Preset to Listing` action when the active order has an imported Etsy listing id.
- The `Assign Preset to Listing` action should assign the currently selected preset to that listing id by updating the preset's listing assignments.
- A preset may be linked to multiple Etsy listing ids.
- A single Etsy listing id should be linked to only one preset at a time.
- When an operator attempts to link an Etsy listing id that is already linked to a different preset, the app must show an explicit confirmation before moving the listing id to the new preset.
- If the operator approves moving a listing id link, the app should remove that listing id from the previous preset and keep the selected preset's other listing assignments intact.
- When the active order's imported listing id is assigned to the selected preset, the `Preset Name` label should show a compact inline `Linked` indicator without adding another row to the preset card.
- When the active order's imported listing id is assigned to a different preset than the currently selected preset, the `Preset Name` label should show a compact inline warning that the listing is assigned elsewhere.
- After `Assign Preset to Listing` succeeds, the app should open a confirmation dialog that clearly states which preset was assigned to which Etsy listing so operators do not need to infer success from subtle status text alone.
- The preset-assignment confirmation dialog should present as an explicit success state, including a green treatment and a visible checkmark.
- In the selected-order workspace, the preview should remain the dominant element in the left column, with connectedness status directly below the preview instead of in a separate full-width row above it.
- The connectedness status card below the preview should show the same left-side face-analysis indicators used in the batch row: spinner while completed-layout analysis is running, checkmark for one connected face piece, and warning plus compact piece count for multiple disconnected face pieces.
- In the selected-order workspace, the per-line controls should sit in a narrower right-side rail and should stack one line card per row instead of showing line cards side by side.
- The right-side control rail should own its own vertical scrolling so additional line-control groups remain reachable as operators add more text lines.
- Each per-line control group should clearly map to a specific entered text line and should appear or disappear as the number of entered lines changes.
- The first text line should not show a `Line Bridge` control because there is no line above it to connect to.
- The left-side production batch should show only meaningful Supabase sync statuses.
- The selected-order header should hold the primary order actions in this order: `Save`, `Save & Next`, and `Cancel`.
- The selected-order header should place `Copy This Design` and `Export This Design` behind a compact ellipsis tools menu instead of keeping them as always-visible primary actions.
- The selected-order header should not hold the layout-copy utility actions; those actions should live in the right controls column above the `Presets` card so they read as layout tools rather than primary order actions.
- The layout-copy utility actions should be labeled `Copy Layout` and `Paste Layout`.
- `Copy Layout` should capture only layout-related settings from the currently selected design.
- `Paste Layout` should apply the copied layout settings to the currently selected design when the selected design is different from the copied source design.
- Copying or pasting layout controls must not copy order text, quantity, buyer metadata, listing metadata, completion state, saved export data, or cached analysis results.
- Pasting layout controls should copy all global layout settings, including preset selection, weld-export setting, backing border, notch fill, uppercase, and global stretch settings, plus every existing line's per-line layout settings such as font choice, letter bridge, line bridge, offsets, text height, horizontal stretch, vertical stretch, and `Lock Text Height`.
- When the copied source and target design have different text-line counts, pasted layout controls should apply line by line only for matching line indexes and should leave unmatched target lines unchanged.
- After pasting layout controls, the target design should be treated as changed, any saved completed/export-ready state should be cleared for that design, and the operator should need to complete it again so fresh analysis and export data are produced.
- The preset editor should use the same practical visual language as the existing global and per-line layout controls rather than exposing raw JSON by default.
- The preset editor should use a master-detail workspace: one column for selecting the preset to edit, and one column for editing that preset.
- The `Size Guides` workspace should include a dedicated place to create, view, and edit named maximum and minimum rectangles.
- The `Size Guides` workspace editor should show a compact list of saved presets assigned to the selected size guide below the size guide editor, and each listed preset should link to that preset on the `Presets` page.
- The preset editor should allow selecting an existing preset, editing its metadata and reusable layout defaults, and saving those changes back to the preset definition.
- Preset ids should be opaque random identifiers generated by the app, remain stable after creation, and not be shown or edited in the operator UI.
- The preset editor should provide a `New Preset` action that starts from a blank or inferred preset draft and can be saved as a new schema-valid preset file and manifest entry.
- The preset editor should represent reusable line settings through operator-friendly sections for `Line Defaults`, `First Line`, `Remaining Lines`, and any exact-index line overrides that exist for that preset.
- The preset editor should show the Etsy listings currently assigned to the selected preset.
- The `Presets` page left preset column should include a search field styled consistently with the app's existing search fields.
- Presets may include fixed designs that are attached to the preset for listing-specific production layouts.
- In the Production Batch editor, selecting a preset that has fixed designs must apply a fixed design to the active design text and preview even when the active Etsy listing is not yet assigned to that preset. If a fixed design matches the active listing id, use that design; otherwise use the first fixed design attached to the selected preset.
- When a selected preset includes fixed designs, the `Presets` page editor should show them as `Fixed Design` cards in the second column.
- The preset editor should allow unassigning individual listing ids from the selected preset.
- The preset editor should allow deleting a saved preset from the `Presets` workspace.
- Deleting a preset must require an explicit in-app confirmation dialog before the preset is removed.
- Deleting a preset removes it from the database along with its listing assignments (December 29, 2026). Designs that used it fall back to the default preset. If the delete fails, the preset and its designs stay as they are and the editor says why.
- The selected-order header action buttons should remain visibly smaller than the preview and top-card content so they do not dominate the editor visually on desktop.
- The app favicon should use bold enlarged white `TFU` lettering with a red outline around the letters themselves, prioritizing legibility in a browser tab at favicon size over decorative detail.
- Command buttons should use one shared enabled color, one shared disabled color, and one shared enabled-hover color across batch tools, editor actions, export/copy/save/complete actions, and destructive actions. Non-command row-selection buttons may remain visually neutral.
- Command buttons should share the same pill-shaped radius as the batch header `Paste` button so the action language stays visually consistent.
- Command buttons should also provide a visible pressed state when clicked or tapped so operators get immediate tactile confirmation that the action was engaged.
- Copy and export buttons should show an in-button working state while copy/export data is prepared and show a brief in-button success state after the clipboard write or file export succeeds. Copy buttons should start clipboard writes immediately from the click action.
- The pressed state should follow the same shared interaction language across batch tools, editor actions, export/copy/save/complete actions, and destructive actions rather than being tuned separately per button family.
- The pressed-state feedback should stay practical and restrained for the production-workspace tone: a darker pressed color, slightly stronger border or inset feel, and a subtle downward movement are preferred over flashy animation.
- Keyboard focus-visible styling should remain distinct from the pressed state so accessibility feedback is not weakened while adding pointer/touch feedback.
- Destructive confirmations such as deleting one batched design or clearing the full batch should use a styled in-app confirmation dialog rather than browser-default confirm popups.

The selected UI direction is the refined shared production workspace layout. Use `docs/mockups/layout-option-b-refined.html` as the primary visual reference for the current desktop implementation pass. The mockup intent is a left-side selector panel with compact workspace tools and a right-side two-column detail workspace where the left column holds listing details, design text, and preview while the right column holds global controls plus stacked line controls when the workspace is editing a badge reel design. Sample renders should use a white raised text layer over a red backing silhouette.

For batch Etsy order sessions, the preferred workflow is:

1. Click Add Order to create a new blank order row in the order-item batch panel.
2. Enter or paste the customer text in the selected-order editor. The order text may contain multiple lines.
3. Adjust the text layout using the existing preview and sliders.
4. Save the layout for that order, saving both text and slider settings while analysis continues in the background.
5. Automatically advance to the next unsaved order.
6. Review the order list before export.
7. Export the active order SVG from the editor.
8. Export all batched orders with text from the order navigation when a batch SVG is needed.
9. Delete a single batch item when it should be excluded from the batch.
10. Clear the full batch and its saved local batch state when starting a new batch.

- Orders should use a single durable lifecycle status on `order_items`: `open` for active work and `complete` for work finished through production batching.
- Orders may also use `skipped` as a durable `order_items` lifecycle status when an imported order should be intentionally excluded from production batching without being completed.
- Skipped orders should be eligible for adding to the active production batch through item actions, selected-order actions, bulk checked-order actions, and API batch-add mutations.
- Adding a skipped order item to the active production batch should reopen it to `open` in the same transactional mutation that creates or reactivates its active batch membership.
- Completed order items should be eligible to be added back to the current active production batch without changing their durable `complete` lifecycle status.
- Skipping an order item should remove any active production batch membership for that order item so it is not included in a production batch, after the operator confirms removal from the batch.
- The Orders workspace should provide a `Skip Order Item` action for individual open order items, ask for confirmation, and then move that item to skipped status.
- The Orders workspace selected-order detail header should collapse order-level actions into a top-right ellipsis menu ordered as `Add to Production Batch`, `Skip Order`, then `Reopen Order`.
- The selected-order-level `Add to Production Batch` action should add all eligible open, complete, or skipped items in the selected order to the active production batch without duplicating existing active batch memberships.
- Only `batch_items` rows with status `active` should count as active production batch membership; historical `skipped`, `completed`, or `archived` rows must not disable Orders batch-add controls.
- The Orders workspace should provide a selected-order-level `Skip Order` action that skips every item in the selected order.
- If any selected-order items are already in the active production batch, `Skip Order` must ask the operator to confirm removing those order items from the batch before skipping the full order.
- Skipping an order item, selected order, or checked orders must preserve the current Orders status filter instead of automatically switching the filter to `Skipped`.
- Skipping or reopening checked orders should return and apply compact order-item status results without reloading the full Orders workspace or production-batch snapshot.
- The Orders workspace should provide `Reopen Order` actions for skipped order items and fully skipped selected orders so accidental skips can be reversed and returned to open status.
- Open order items close automatically once their marketplace order is finished, so the app's open counts match ShipStation's Awaiting Shipment. After each hourly sales sync, an open item whose order is `shipped` in the sales ledger becomes `complete`, and one whose order is `canceled` or `refunded` becomes `skipped`. Items in an active production batch are left open for the batch to close. Only rows still `open` are changed, and the sync's job summary lists the closed order numbers.
- The dashboard's Open Queue counts only open items that have a marketplace order number. Items added to a batch by hand have none, are not waiting in ShipStation, and are left out of its orders, units, ship-by and Needs Tag counts.
- The Orders workspace must also allow completed orders to be reopened from `Complete` to `Open`, returning them to the open order queue without adding them to the current production batch. Adding a reopened order to production remains a separate operator action.
- The app should stop using `archived` as an order or batch-membership lifecycle status for new workflow behavior.
- Completing a production batch should mark every order item currently in the batch as `complete` and remove those items from the active production batch view.
- Adding order items to a production batch should return and apply compact mutation results instead of reloading the full Orders workspace and production-batch snapshot when the existing client state can be updated safely.
- Adding items and completing a production batch should execute their related database writes transactionally and minimize serial database and network round trips.
- Independent startup resources, including fonts, presets, the active production batch, and workspace fonts, should load concurrently where they do not depend on one another.
- When production-batch requests fail because the Supabase access JWT expired, the app should refresh the browser session and retry the request once without alerting the operator; it should require sign-in only when the session cannot be refreshed.
- Orders and production-batch API responses should expose server timing information, and requests taking at least one second should emit structured slow-request diagnostics.
- Production-batch saves time each database step separately (conflict load, stored-item read, reference checks, order-item save, batch row, membership, designs, design lines, reload) and record whether the save was scoped, how many items changed, how many items the snapshot carried, and the request size, so a slow save shows which step took the time. Diagnostics never include order text or customer data.
- A production-batch save updates the existing batch row without writing `workspace_id` and inserts the row only when the batch does not exist yet. Writing `workspace_id`, even unchanged, fires the batch visibility trigger, which rebuilds Orders-page batch visibility for every order group in the workspace and made each save take seconds.
- Vercel server functions run in `cle1` (Cleveland), next to the production Supabase project in `us-east-2` (Ohio). Every API call to the database is a network round trip, so the functions and the database must stay in the same area; if the Supabase project moves, move `regions` in `vercel.json` with it.
- Production-batch loads and saves run independent database calls together instead of one after another: a scoped load fetches the batch, membership, order items and designs at once, then the design lines; a save runs its stored-item, preset and size-guide reads together, and after the order items are written it writes the batch row and membership alongside the designs and design lines. A save reports a failure only after both write chains have finished.
- If any current production batch items are not visibly Ready/Exported or lack export-ready saved geometry where that can be checked, completing the production batch should show an explicit warning confirmation before proceeding.
- The Orders workspace should default to showing only open orders.
- The Orders workspace should provide a status filter with `Open`, `Skipped`, `Complete`, and `All` options.
- The Orders workspace status and batch filters should remain compact and left-aligned instead of stretching across the full width of the orders table, while adapting to narrow mobile viewports without overflowing.
- The Orders workspace should provide a server-side `Ship By` date filter with quick options for `Today` and `Tomorrow`, plus an inclusive custom date range that permits an open start or end date. Quick dates should use the operator's local calendar date, and changing the date filter should reset Orders pagination.
- The Orders workspace should show a compact lifecycle status indicator on each grouped order row and in the selected-order detail header, using the durable order status values `Open`, `Skipped`, and `Complete`; `Open` and `Complete` indicators must use clearly different colors so active work does not read as finished work.
- The Orders workspace should provide a search field matching order number, buyer, listing, transaction, color, and design text.
- Orders search must use case-insensitive substring matching across the entire authenticated workspace rather than only records already loaded in the browser.
- Orders list and search responses must use deterministic cursor pagination, return no more than 50 complete order groups per page, and never split a multi-item order across pages.
- Changing Orders search, lifecycle status, or batch-membership filters must reset pagination; loading another page must preserve checked orders and the selected order.
- When the Orders workspace has visible rows but no valid selected row, it must automatically select the first visible order, including after initial navigation or a query change removes the previous selection.
- The initial scalable Orders search implementation must not add fuzzy matching, a denormalized search projection, or search-maintenance triggers; specialized search indexing should be added only after representative query measurements justify it.
- The Orders workspace should provide a batch-membership filter for all orders, orders in the active batch, and orders not in the active batch.
- The Orders workspace should provide a `Select all visible` checkbox that selects or clears every order currently shown after search, status, and batch filters. The checkbox should show an indeterminate state when only some visible orders are selected and should feed the existing `Add Checked to Production Batch` action.
- Pasting Etsy line items should be idempotent by durable imported order-item id: items already present in the order database should not be re-imported, re-counted as new imports, reopened from `complete` to `open`, or have their existing design data overwritten. Production Batch paste may still add an existing open database item to the active batch when it is not already in that batch.
- The Etsy Orders page copy helper should copy every visible Etsy line item, including items with no Personalization variation or blank personalization text, so non-personalized orders remain visible in the Orders workspace.
- The Amazon Seller Central order copy helper should copy Amazon order items into the same clipboard item format used by the Etsy copy helper so existing Orders and Production Batch paste flows can import either marketplace source through the same normalization path.
- Imported Amazon order items should use Amazon `Order Item ID` values as the durable imported order-item identity when present, with the Amazon order id as the order number and the ASIN, SKU, product title, image, quantity, color, and customization text mapped into the existing imported order metadata fields where practical.
- Imported Amazon order items must support preset-to-listing assignment. Use the ASIN as the preset listing identity when ShipStation provides it; when ShipStation omits the ASIN, use the item's SKU so the imported order retains a stable assignable listing identity.
- Etsy imports must treat the variation label `Heart Color` as an alias of `Color` when populating the imported order item's color.
- Amazon and Etsy imports must extract the customer's badge-reel type selection from marketplace fields labeled `Badge Reel` or `Badge Reel Type` and normalize equivalent marketplace answers to one stable, marketplace-neutral identifier.
- Canonical badge-reel type identifiers must be stored in a dedicated nullable `order_items.badge_reel_type_id` field. Supported canonical types are `swivel-alligator`, `heavy-duty-belt-clip`, `mri-safe`, `belt-clip`, and `heavy-duty-carabiner`. Marketplace spellings that mean the same thing must resolve to the same ID; for example, `Swivel Alligator Clip` resolves to `swivel-alligator`, while `Belt Clip-Heavy Duty` and `Heavy Duty Belt Clip` resolve to `heavy-duty-belt-clip`.
- Manual Amazon and Etsy clipboard exports must retain the raw option value when a badge-reel choice is present but unrecognized, so a newly introduced marketplace value can be diagnosed without recapturing private order-page data.
- Badge-reel type matching must ignore case, surrounding whitespace, and punctuation differences. Missing or unrecognized selections must not fail an import; the canonical field remains null and the original marketplace value remains available in existing source metadata.
- A re-import may populate a missing canonical badge-reel type but must not replace an existing non-null canonical type or overwrite saved design data.
- Historical Amazon and Etsy order items should be backfilled from their retained marketplace source metadata where a known badge-reel type can be resolved.
- The first public badge-reel candidate is authoritative even if blank or unrecognized. Future Amazon imports retain only its presence and canonical outcome in a compact marker, without duplicating raw values or internal fields; accepted response arrays and design text remain unchanged. Historical Amazon rows without the marker use retained accepted responses.
- Historical untagged Etsy rows are identified by their retained variations array. Marketplace-tagged rows use only their own marketplace's source shape; malformed retained arrays are treated as empty. Backfill must preserve existing non-null IDs, source JSON, order status, designs, and batch membership.
- Concurrent duplicate imports must preserve the already stored order and design atomically, and import counts must include only newly inserted rows. Compact Orders metadata must carry a safe candidate-presence signal so unresolved selections display `Unrecognized` before detail loading and after detail failures, without exposing raw answers.
- When Amazon customization data includes separate design text fields such as `Name` and `Title`, the Amazon copy helper should copy those values as separate design-text lines in the same order they appear in the customization data.
- Orders workspace paste may send the active production batch id as read-only membership context so the returned Orders list preserves accurate `In batch` labels; it must still import to Orders only and must not create batch memberships.
- Order import and batch-assignment actions should keep their in-progress UI state, and should keep selected-design save controls disabled, until the database mutation and any required production-batch snapshot refresh have completed.
- Successful order paste actions should open a paste summary dialog showing newly imported designs, skipped duplicate designs, and designs added to the active production batch when applicable.
- The Orders workspace should provide one `Import` action that imports from Etsy and Amazon as one operator operation.
- The combined import status dialog should report `Imported`, `Existing`, and `Failed` counts separately for Amazon and Etsy plus a sum total for each result. It should not show a `Needs review` result because every production-batch design receives operator review.
- Amazon-specific synchronization warnings and safe failure details should remain visible below the combined import summary when applicable.
- When an operation progress dialog opens, it must immediately clear and hide metrics from the previous operation until the current operation completes.
- When a save receives a production-batch revision conflict but the latest saved design content is unchanged and only revision/audit metadata moved forward for the same row, the app should refresh its revision metadata and retry the save once instead of forcing the operator to reload and redo the design.
- The production order-item revision guard must return SQLSTATE `PT409` (HTTP 409) instead of the transient serialization code `40001`, so PostgREST returns a conflict without retrying indefinitely. The API must recognize both codes during rollout, preserving revision and explicit color safeguards. Verify stale saves through the Docker-backed local HTTP RPC, with a bounded response time, before deployment.
- When a production-batch design save fails because of a transient network error, timeout, or server error, the app should retry the same scoped save once without interrupting the operator.
- If a production-batch save was committed but its response was lost, and the authoritative remote design exactly matches the attempted design apart from revision and audit metadata, the app should treat the remote design as confirmation that the save succeeded.
- If production-batch save recovery fails, the app should stop further saves for that page session, keep the current draft visible, and show an in-app dialog recommending an app reload with `Reload App` and `Keep App Open` actions.
- Production-batch save failures and recovery attempts should write useful browser-console diagnostics including the failure phase, attempt, retryability, HTTP status when available, error name and message, batch id, and affected order-item ids. These diagnostics must not include access tokens, request headers, full snapshots, design text or settings, imported source metadata, or other customer data.
- In the Orders workspace selected-order item cards, each card title should be `Order Item`, with imported listing text in the header, imported Etsy listing image in the left body column, and saved design preview in the right body column. The bottom metadata should show `Personalization: <design text>`, imported color, badge-reel type, and quantity as stacked rows in that order. Recognized types use their canonical display label; missing types display `Not set`; retained but unrecognized marketplace values display `Unrecognized`.
- In the Orders workspace order list, each grouped order row should show the imported listing image from the first order item at the beginning of the row; grouped orders with multiple order items should show a compact stacked thumbnail treatment.
- In the Orders workspace order list, buyer name, ship-by date when available, item count, and active-batch membership should each appear on its own clearly labeled metadata line rather than being concatenated into one line; each line's label and value should be vertically centered with one another.
- In the Orders workspace selected-order detail header, imported Etsy and Amazon orders should use the same `Order <order number>` title format with a compact accessible marketplace icon; the displayed number may fall back to item source metadata, while genuine manual orders should retain the `Manual Order: <design text>` title without a marketplace icon.
- In the Production Batch row list, each row should show the imported listing/product image when available and should not show the imported listing title; row text should prioritize the order number, buyer, personalization, status, and connectedness indicators.
- In the Production Batch selected-order editor, imported order metadata should identify the actual marketplace, including `Etsy` for Etsy orders and `Amazon` for Amazon orders, instead of always labeling imported order numbers as Etsy.
- Production Batch SVG export and copy should append `xN` to each nonblank color label when the total exported item quantity for that color exceeds one. Sum purchased quantities case-insensitively across exported design rows, defaulting missing or invalid quantities to one; do not count orders or design rows (for example, Pink designs with quantities 2 and 3 should each be labeled `Pink x5`). A single design with quantity 4 should be labeled `Pink x4`.

- Save analysis and SVG export must resolve the selected font asset, including uploaded font URLs, without silently substituting Candlepin or another default when that asset is unavailable. Uploaded-font geometry cached before this correction must require fresh analysis before export; saved text and layout controls must be preserved.
- Clicking `Save` should immediately mark the current design as finished for editing, even if connectedness analysis is still running in the background.
- Returning to a design after `Save` or `Save & Next` while geometry analysis is pending must preserve its saved text and layout settings, keep its pending analysis eligible to finish saving, and must not reapply the listing preset.
- Saving an existing design through a scoped production-batch save must update only that design's order and layout data; it must not rewrite `batch_items` membership or positions, including when active batch positions contain gaps after removals.
- After clicking `Save`, both `Save` and `Save & Next` should stay disabled for that design until the operator changes the text or layout settings again.
- The selected-order `Cancel` button should stay disabled until the active design has unsaved changes relative to its last saved shared design state.
- Clicking `Cancel` should restore the active design text and layout settings to the last saved shared design state without publishing a new production batch revision.
- The `Save & Next` button should be disabled whenever there are no other batched designs that are still incomplete.


## Local Development Port Requirements

- Each checkout or Codex worktree must derive a stable pair of local app server ports from that worktree identity.
- Servers started for operator/manual testing use the worktree's `user` dev-server port by default.
- Servers started by automated agent testing, including Playwright through `npm run test:e2e`, use the same worktree's separate `test` dev-server port.
- The two ports for a worktree must be adjacent and must not overlap with the paired ports assigned to another worktree slot.
- Dev-server startup should fail clearly when the assigned role port is already occupied instead of silently moving to a different port. A one-off `PORT` override remains allowed when an explicit temporary port is needed.


### Approved Amazon sandbox milestone

- Sandbox listing requests use only the North America static sandbox, with stable `TFY-` plus draft UUID SKUs. Require saved approved copy and images and a successful latest preview for the same revision before submission.
- Persist workspace-scoped attempt history, serialize requests, block duplicate accepted submissions, and block automatic retries after uncertain submissions. Static status checks cannot establish real persistence. Production submission remains disabled.
- Provisional payloads use `PRODUCT`, `Generic`, the declared GTIN exemption, and `LISTING_PRODUCT_ONLY`; omit price, offers, quantity, and reference ASINs. Canned success does not validate seller-specific attributes or image acceptance. Content hashes exclude expiring image URL signatures, binding reviewed asset IDs and draft revisions.
- Local sandbox and generation-provider credentials load through an explicit server-only allowlist from ignored `.local` files. Unconfigured generation actions remain unavailable; manual copy and image preparation remain supported.
- The Listings sidebar button must use the same compact row height as the other workspace buttons; flexible remaining space belongs below the navigation items. When the window is too short for the whole menu, the menu scrolls and the page keeps its height (December 23, 2026).
- Listing copy generation and image preparation both use the Gemini API (moved off OpenAI on 2026-12-23) with the single server-only key `LISTING_GEMINI_API_KEY`. Images use Nano Banana 3 (`gemini-nano-banana-3`) at 2K square JPEG; copy uses `gemini-3.8-flash`. `LISTING_GEMINI_IMAGE_MODEL` and `LISTING_GEMINI_COPY_MODEL` optionally override those defaults. Image preparation produces an unapproved derivative that can alter product details, so approval requires review of lettering and clear hardware.
- Local Etsy authorization may use a registered Tailscale Serve HTTPS callback. Load only named Etsy configuration keys from ignored .local/etsy.env; keep the local Supabase target and begin authorization on the callback hostname.
- Failed Listings requests must show a dismissible, keyboard-accessible error dialog as well as an inline message, without losing draft edits. Gemini billing/quota exhaustion, invalid credentials, declined content, model/access restrictions, rate limits, and timeouts must have actionable sanitized messages; provider authentication errors must not sign the operator out of the app.

- Listings error messages must use red text in both pop-up dialogs and inline notices, including input validation errors. Informational status messages retain neutral styling.
- Generated Amazon copy must use five distinct, concise, customer-focused bullets covering supported personalization, visual design, materials/construction, optional reel upgrades, and intended use. Use another verified detail when a topic lacks evidence; put missing facts in warnings. Avoid repetition, filler, keyword stuffing, and unsupported benefits. Describe the topper-only base option and additional-charge reel choices through Amazon customization accurately, without numeric prices or implying universal reel compatibility.

- Pending Listings API requests must immediately show a working dialog with an indeterminate activity indicator, prevent duplicate actions, and close on completion or transition to the error dialog on failure. Copy generation and image preparation must identify the operation in progress.

- Listings validation must preserve the operator's entered price and import URL across dialogs and rerenders. Blocked actions and upload validation failures must use the same error dialog as failed API requests. Copy generation must allow slow provider responses (up to 150 seconds) while preventing overlapping operations.

- Listing copy replacement and image preparation confirmations must use accessible in-app dialogs matching the app dialog styling, with explicit action and Cancel buttons, Escape dismissal, and focus restoration. Do not use browser-level confirmation prompts for these actions.

- Listings preparation uses a top, entirely read-only Etsy source card (title, description, original images, and source facts), then Generate copy, then an Amazon details card containing editable copy, gallery review, approvals, save, and sandbox controls. The Amazon card shows as soon as a draft opens, before any copy is generated (changed December 24, 2026; it used to stay hidden until Generate copy was pressed), so the product type, details, and checklist can be used first.
- The Amazon details card must present copy, gallery review, and sandbox controls as flat sections within the main card, without nested card borders, backgrounds, or inset padding. Use headings and spacing to distinguish sections.

- Selecting a main listing image or changing gallery/copy approval checkboxes must preserve page and editor scroll position and keyboard focus.

- Place Edit prompt next to Generate copy. Its in-app dialog loads the current workspace copy prompt and offers Save and Cancel. Save persists to the database and future generation reads the saved workspace prompt; Cancel discards edits. Default to the existing prompt until saved. Retain edited text on save failure, show actionable red errors and working status, and enforce nonempty prompts up to 20,000 characters. Prompt changes do not modify existing listing copy.

- Copy generation supplies the saved editable prompt with the imported Etsy title, description, facts, reference URL, and up to ten original photos in source order. Send image bytes directly so private local storage is supported, exclude prepared/uploaded Amazon images, and do not depend on web browsing. Keep the exact default prompt: Generate Amazon production description and five bullet points for this Etsy listing. Bound photos to 10 MB each and 24 MB total; report failures without replacing saved copy. Keep working and red error dialogs.
- Rules built into copy generation (operator approved, December 27, 2026). They always apply, whatever is saved under Edit prompt, and the saved prompt is not changed.
  - Generated titles have 75 characters or fewer, counting spaces. The app counts before saving and asks for a shorter title up to two more times. If it is still too long, an error shows and the saved copy stays as it was. A title is never cut off.
  - Everything a buyer must know before ordering, in the Etsy text or in the words on the photos, belongs in the bullets or description: what is not included, what the buyer must already have, and which choices don't fit well. Shipping, returns, shop policies, and links stay out.
  - Only facts from the Etsy listing and its photos. A second request compares the finished copy with them, looking for missing warnings and unsupported claims. Problems are corrected once and checked again; what is still open shows under `Needs review`, in place of what the check of an earlier copy left there. If the check itself fails, nothing is saved.
  - Written-out `\n` characters become real line breaks before saving.
  - A person still reads the copy before approving it. Only the first ten Etsy photos are imported, so a warning on a later photo is not seen.

- Uploading a listing image must work with unsaved copy, price, approval, and image-selection edits. Merge the uploaded asset and latest saved revision into the local draft without saving or discarding those edits; retain raw invalid price input and show upload progress and actionable errors.

- Listing image uploads use the label Upload image and support a drag-and-drop zone with the same file validation, progress, errors, and unsaved-edit preservation as the file picker. Copy approval must respond to checking and unchecking and persist when the draft is saved.

- Place the Choose File button inside the listing image dropzone, using the shared app button styling with concise upload instructions.

- Gallery review displays a live count of included images out of nine. Turn the count red and explain the limit when more than nine are included.

- Excluded gallery images disable Main image and Approved controls. After a sandbox preview attempt, invalid copy fields, missing approvals, and invalid image selections receive red error borders and aria-invalid; highlights update as the operator corrects each issue.

- Label original-image background preparation buttons Remove background.
- Remove background makes a finished Amazon main photo (operator, December 26, 2026). Gemini only cuts out the product on white; the app then finishes the photo the same way every time (`api/_lib/listing-image-finish.js`):
  - Everything outside the product and its shadow is exactly RGB 255, 255, 255.
  - The product's longer side fills 85% of a 2048 px square, and the product is centered.
  - The operator's approved shadow is added in the product's outline. On a 1550 px square it is two black layers, scaled to the picture size: blur 26 px, 10 px left, 24 px down, 30% strength; and blur 8 px, 5 px left, 9 px down, 34% strength. Blur is the Gaussian standard deviation, checked against the approved magnetic name tag photo.
  - If the clear strap, its snap, or its metal loop is cut off in the photo, Gemini completes it, so the whole strap shows (operator, December 26, 2026; this replaced keeping it cut off). Nothing else may be added or completed. The app sends Gemini the photo with white space around it to make room. If part of the product still runs off the picture, nothing is saved.
  - No wood grain or tint of the old background may show through clear plastic. A Gemini text model looks at each result, and if it sees any, Gemini cleans the strap, at most twice. Only the strap is taken from a cleaned photo; the badge stays as it was. If the strap still isn't clean, or the check gives no answer, nothing is saved.
  - A new prepared photo arrives with Include unticked, so it doesn't change which photos the draft uses until someone picks it.
  - If the outline can't be found or the background isn't pure white, the app says so and saves nothing.

### Production Amazon listing integration

- For Etsy source 4357670739, the operator confirmed packaged dimensions 3 × 2 × 1 inches, packaged weight 1.1 ounces, manufacturer Thankful For You, generated part number TFY-4357670739, special feature Personalized, and closure type Clip. These facts are scoped to this product and must not become assumptions for unrelated imports.
- Newly created listing drafts default to packaged length 2 inches, width 3 inches, height 1 inch, weight 1.1 ounces, manufacturer Thankful For You, part number TFY-010, special feature Personalized, and closure type Clip. Apply these defaults only when creating a new listing; do not backfill existing listings or replace operator-saved production details.

- Production LWA credentials are stored separately in the Git-ignored `.local/amazon-sp-api.production.env`. Never substitute production credentials into sandbox configuration.
- A production read-only lookup confirmed `BADGE_HOLDER` for the US marketplace. The generic enforced `LISTING_PRODUCT_ONLY` schema requires batteries_required, brand, bullet_point, country_of_origin, item_name, product_description, and supplier_declared_dg_hz_regulation. Seller-specific and conditional requirements still need verification using the merchant token.
- Use product-only submissions without offer or inventory attributes for initial inactive creation, then retrieve processing issues and verify the listing is not BUYABLE. An accepted response alone is not proof of completed creation.
- Production validation must precede creation and be bound to the saved draft revision and approved assets. Keep production attempt history separate from canned sandbox results; reconcile uncertain submissions before retrying and avoid overwriting an existing unrelated seller SKU.
- Amazon must be able to retrieve the selected image URLs. Local Supabase and tailnet-only addresses cannot serve as production delivery URLs. Use the approved private cloud image-delivery bucket with signed HTTPS URLs.
- Operator supplied the seller ID (merchant token), country of origin, battery and dangerous-goods declarations, and chose local app operation with private cloud image delivery. Validate seller-specific requirements before submission.

- Operator confirmed production product declarations: country of origin USA (`US`), no batteries required, and not classified as dangerous goods (`not_applicable`). Vercel was upgraded to Pro on 2026-09-16, removing the prior Hobby-plan commercial-use blocker and authorizing the hosted production workflow. Supabase remains on the Free plan; no further paid upgrades are authorized without operator approval.

- Production may run on Vercel Pro. Keep production credentials in server-only Vercel Production environment variables using separate `AMAZON_PRODUCTION_*` names, without overwriting sandbox credentials, and retain the ignored local configuration for local production testing. Use the operator-confirmed seller ID from private configuration.
- Production UI offers Validate with Amazon, Create inactive Amazon listing, and Check Amazon status. Creation requires a saved, approved current revision, successful production preview, and explicit in-app confirmation. Show working, result, and error dialogs; distinguish request acceptance from confirmed inactive processing.
- Each listing has its own operator-confirmed Amazon production facts: packaged length, width, height, weight, manufacturer, part number, special feature, and closure type. Operators must enter finite positive dimensions and weight plus nonempty text values of at most 200 characters, save the facts with the listing, then validate that saved revision. Editing any fact makes the draft dirty and invalidates prior production validation; an attempted validation with incomplete facts must keep edits, highlight the relevant fields with accessible inline errors, and explain the issue in the shared error dialog without contacting Amazon.
- Production attempt history is seller-scoped and separate from sandbox history. Require a matching content hash and revision before creation; block repeat accepted or uncertain submissions and check existing SKU before creating.
- SKU rule for new Amazon listings (operator, December 23, 2026): use the Etsy listing's SKU field when it has one; otherwise use the Etsy listing ID, which ShipStation also uses. When the listing has several SKUs, the operator picks one before validation. The SKU comes from the last Listings refresh or the draft's import, whichever is newer; if neither has read it, validation is blocked until a refresh.
- The SKU is fixed once a listing is sent. Later Etsy SKU changes do not change it or break the link to the Etsy listing. Drafts already sent keep their original `TFY-` SKU, and existing Amazon SKUs are never renamed. A preview counts only for the SKU it checked. Creation stops if the SKU is already on Amazon or was used by another draft.
- Assumption: each Etsy listing still has one Amazon draft. A draft creates one Amazon listing, or one color group (below).
- Amazon refuses WebP images (seen live December 23, 2026: issue 20015 on three listings). Etsy photos are requested as JPEG or PNG, and any stored WebP is converted to JPEG, on white, when it is staged for Amazon. Stored originals do not change.
- Photo updates (operator approved, December 23, 2026): once a draft has been sent, `Preview new photos` checks its selected, approved photos with Amazon and shows them next to the photos now on Amazon. Only `Send photos to Amazon` changes the live listing, and only its photos. When fewer photos are sent, the later positions on Amazon are emptied, so a photo Amazon rejected earlier cannot keep its error there. Each check and send is kept in the attempt history, with the previous photo links. A changed draft needs a new preview. Problems elsewhere on the listing do not block photos.
- Price and quantity on the draft (operator approved, December 24, 2026): the draft holds an Amazon price (default USD 19.99, topper only) and a quantity (default 500, also for older drafts). Creating the listing still sends neither. Once the listing is on Amazon, `Offer for sale` checks both with Amazon, shows them for review, and sends them only after Confirm, through the same change log, permission, and customization tick as `Edit listing`. Order of the steps (operator, December 25, 2026): Seller Central takes the customization only once a listing is offered for sale. So when `Check Amazon status` finds the listing published, its price and a quantity of 1 are shown for Confirm; the operator then adds the customization, ticks it, and raises the quantity to the draft's. A listing published earlier gets the first step with `Offer for sale`. Until the quantity is raised, the draft warns that a customer could buy that unit without entering any text. If it sells, the app does not add another by itself. A product set to `No customization` gets its full quantity at once. A price or quantity Amazon already has is left alone, including 0 stock on a listing with a price; it is changed with `Edit listing`. Different values on the draft replace a price or quantity change that is still waiting.
- The draft then shows the price and quantity on Amazon, whether customers can buy the listing, and Amazon's reasons when they can't. Quantity is not topped up as orders come in. The quantity is stored in `amazon_production_details`, so no database change was needed.
- Product type on the draft (operator approved, December 24, 2026): Amazon suggests product types from the title or other words, and a person picks one. The app never picks. Drafts are badge holders until someone changes the type, and the type is locked once the listing was sent to Amazon.
  - For the chosen type the page shows the fields Amazon requires, with Amazon's names and answers. Fields the app fills in itself are not repeated, and optional fields are left out, except manufacturer, part number, package facts, special feature, and closure when the type has them, and any field Amazon asks for when it validates.
  - Badge reels keep their starting values and are sent exactly as before. Amazon's extra fields never block a badge reel in the app.
  - Changing the type from badge reel clears reel values nobody edited; edited values stay. Another type starts with the manufacturer and a part number made from the Etsy listing number. It can be saved unfinished, but not validated.
  - Amazon puts most requirements in conditions. They are checked against the saved draft, again after each save, and again at validation; rules met by any one of several fields are left to Amazon's own check.
  - A required field with a layout the page can't show is named and stops validation; that product is finished in Seller Central. Changing the type of listings already on Amazon is not offered.
  - The type and answers are stored in `amazon_production_details` (`productType`, `attributes`), so no database change was needed. The barcode exemption may not cover other types; the operator requests one from Amazon when needed.
- Go-live checklist on the draft (operator approved, December 24, 2026): `Ready to sell?` shows eleven lines as done, missing, or not checked yet, each with a short reason and a link to the place to fix it. It is guidance only and blocks nothing.
  - Before the listing is created: title, description, and five bullets; approved copy; main photo and approved photos; the details Amazon requires; and a passed `Validate with Amazon` for the saved draft. These lines follow unsaved edits.
  - After it is created: offered for sale with a price and quantity, photos showing on Amazon, customization, the full quantity, problems in Amazon's own words, and whether customers can buy it. These come from Amazon and show when they were last read. `Check Amazon again` reads them again. Until then they say not checked yet.
  - `On sale on Amazon` (operator approved, December 27, 2026) comes after the full quantity and does not count toward the eleven, because every sale ends. It is done while any sale price is running, and shows the price, end date, and regular price. Otherwise it says there is no sale, when it starts, or when it ended. With variations it is done only when every variation is on sale, and names the ones that are not. It links to the Amazon listing's page, where `Edit listing` sets the sale. It is part of the same read from Amazon and changes nothing there.
  - `Ad campaign on Amazon` (operator approved, December 28, 2026, To-Do item 50) comes right after `On sale on Amazon` and does not count toward the eleven, because a listing can sell without ads. It is done when a running or paused Sponsored Products campaign includes the listing, and names each campaign as running or paused, also when only its ad group or the product in it is paused. Ended and archived campaigns do not count.
    - It says not checked yet, never not yet, when the listing is not on Amazon or the ads can't be read. The ads are read separately, so slow ads never hold up the other lines.
    - With variations, one advertised variation is enough, because they share one product page. The line names which variations each campaign includes and which are not advertised.
    - Products are matched by ASIN. It is read when the draft opens and with `Check Amazon again`. It links to the Amazon Ads page, and it never starts or changes a campaign.
  - `Customization done in Seller Central` is a tick a person makes, because the app can't see it. It can be made once the listing is offered for sale, is saved with who made it and when, and can be cleared. A product set to `No customization` doesn't need it.
  - The tick is the same one `Offer for sale` asks for: a tick in either place counts in both, and a review with a saved tick shows who made it and when instead of asking. Raising the quantity of a product with customization above 1 requires it. `Edit listing` on a live listing keeps asking each time.
  - A title over 75 characters, counting spaces, gets a warning with its length. It is never blocked or shortened when a person typed it. The limit is Amazon's rule since July 27, 2026, for everything except media.
  - The tick is stored in `amazon_production_details` (`customizationCheck`), set only by the server, so no database change was needed. It is never sent to Amazon, and does not change the draft's revision or undo a passed validation.
  - All lines done does not promise a sale; Amazon can take an hour or more to show photos and prices. The checklist is not added to listings without a draft.
- Variations on the draft, for now only by color (operator approved, December 26, 2026): `This product has variations` turns a draft into one Amazon variation group. The page says "variation", not "color" (operator, December 26, 2026). Without it a draft works exactly as before.
  - A group is one main entry that nobody can buy (no price, stock, or package details) plus 2 to 20 colors. Each color is its own Amazon listing with its own name, SKU, main photo, price (default: the draft's), and quantity (default: the draft's). The description, bullets, product details, and other photos are shared. A color's main photo never shows on another color. Nine photos at most per listing. The main photo is chosen from a dropdown that shows the photos themselves and marks the ones another variation uses.
  - Variations are typed in or loaded from the options of the Etsy listing. Suggested SKUs are the Etsy SKU of that option, otherwise the draft's SKU plus the color (`4648908624-MIRROR-SILVER`); the main entry gets `-PARENT`. SKUs can be edited until they are sent. After that the name, SKU, and title stay, the color cannot be removed, and the draft cannot switch between single and group.
  - Each variation can have its own title (operator approved, December 27, 2026). Left empty, it uses the draft's title, shown in grey. The main entry always has the draft's title.
    - Each box counts its characters and warns above 75. `Ready to sell?` names the variations that are too long. The warning never blocks. Titles are typed by hand: the app never adds the color name itself, and `Generate copy` writes only the draft's title.
    - Changing a variation's title clears `Copy approved`. `Validate with Amazon` and creation use each variation's own title, and the review shows the title of every listing it creates.
    - A sent variation's title is changed with `Edit listing` on the live listing. A later change to the draft's title does not change variations that have their own.
  - One `Validate with Amazon` checks the main entry and every color, shows each result, and creates nothing. While the main entry does not exist yet, Amazon's complaint about only the link to it is shown as a note, because it is checked again when the color is created. A SKU that already exists on Amazon stops that entry.
  - One review and one Confirm create everything, main entry first. The first refusal stops the rest. `Send the rest` later sends only what is missing, including colors added afterward. The app never sends a SKU twice, unless Amazon still did not show it at a check more than 30 minutes after it was sent.
  - Offering for sale follows the same steps for each color: price and 1 unit, customization in Seller Central with its own tick, then the full quantity. One review covers all colors that are ready for the same step. The main entry is never offered.
  - The go-live checklist has a line for the colors, and a line after creation is done only when every color is. The Listings page links the main entry and every color to the draft's Etsy listing.
  - Not included: colors for groups or listings made outside this draft page, sizes, and reel types as variations (reel types stay in the customization template).
- Photo order in a draft (operator, December 30, 2026): every included photo in `Gallery review` can be dragged into place (operator, December 30, 2026), or moved with its `Position` list, which also works with a keyboard. The order is saved with the draft, and Amazon gets the photos in that order.
  - A mouse can drag the picture or the handle above it; a finger drags the handle, so the page can still scroll. Escape cancels. After a move, photos that are not included go behind the others.
  - The main image is always first. To put another photo first, choose it as the main image. Changing a position does not remove an approval.
  - With variations, each one shows its own main photo first, then the shared photos in the chosen order.
  - Photos added later go last. The order of the Etsy photos, and the photos used to write copy, do not change.
  - For a listing already on Amazon, the new order is sent only with `Preview new photos` and `Send photos to Amazon`.
- Deleting photos from a draft (operator, December 26, 2026): every photo in `Gallery review` has `Delete`, with one confirmation. The draft must be saved first.
  - Uploaded and prepared photos are deleted for good, with their file in the app. A deleted Etsy photo leaves the Amazon photos but stays in `Etsy listing details`, where `Add to Amazon photos` puts it back, not included. The Etsy listing never changes. Putting a photo back changes only the draft.
  - The main image, a variation's main photo, and the last photo can't be deleted. The app says to choose another main photo first and never picks one itself. Photos are deleted one at a time.
  - A photo that is on Amazon is taken off there first, from the main entry and every variation that shows it. The same window shows the photos before and after, and names the listings. Only that photo changes; other unsent draft changes are not sent. If it is still the main photo on Amazon, the draft's new, approved main image takes its place. Only people under `Who can confirm` can do this; others can delete photos that are not on Amazon.
  - The photo leaves the draft only after Amazon accepted the change for every listing. If one refuses, the app says which ones are done, and `Delete` tries the rest again.
  - Amazon gives photos its own links, so the app compares the pictures themselves. When it can't tell for sure, or Amazon may still be working on photos sent in the last 6 hours, it changes nothing and says so. When a photo can't be loaded from Amazon, the message names the photo and the reason.
  - Assumption: only the photo's position on Amazon is emptied, because sending the other photos again could make Amazon refuse one of them. The next photo update fills such a gap.
  - Copies made earlier for Amazon to download stay in the private amazon-listing-delivery bucket.
- Deleting a draft (operator, December 27, 2026): the draft page has `Delete draft`, with one confirmation that names the product. Everyone who can edit drafts can use it.
  - Only for a draft that was never sent to Amazon. When a send was accepted, is running, or has an unclear outcome, the button is not shown and the database refuses the delete. A send that Amazon refused does not count.
  - It deletes the draft's text, details, photo choices, approvals, and check history, and the app's copies of its photos, for good. There is no undo. The Etsy listing, orders, presets, and the product's customization setting stay, and nothing goes to Amazon.
  - If the draft changed after it was opened, the app refuses and asks to reload it.
  - Afterward the app opens Listings, where the product shows `Create Amazon Listing` again. Listings rows have no delete button.
- Cloud image delivery uses a separate private amazon-listing-delivery bucket. Copy only selected approved immutable raster bytes from the authorized workspace and draft, address copies by content hash, and supply seven-day signed HTTPS URLs. Keep original local files and drafts unchanged. The operator approved the bucket migration on 2026-09-16; it was applied to live project oezjskcygvfyezvoulzw and recorded remotely as migration 20260916173933 (amazon_image_delivery_bucket), corresponding to checked-in 20260916173933_amazon_image_delivery_bucket.sql. Cloud storage credentials were configured and verified against the private bucket on 2026-09-16. The operator explicitly approved uploading the nine selected listing images; all nine private uploads and signed image downloads were verified on 2026-09-16 without changing the local draft or creating an Amazon listing; no Vercel upgrade is requested.

- Orders with no open items are closed: all complete remain Complete, all skipped remain Skipped, and mixed terminal items are Closed/archived. Closed groups must not appear in the Open view. Skip is available whenever open items remain, independently of Reopen, and preserves completed and previously skipped items.

### Production Batch metric units (2026-11-12)

- Label the quantity sum `Pieces to produce`, with the tooltip `Total quantity across all designs`.
- Show readiness as `Designs ready` with a ready-design count out of the total design count (for example, `22 of 22`). Ready includes saved and exported designs. Quantities do not multiply design status counts.
- Label the remaining status metric `Designs in progress` so all status counts have explicit units.

### Production Batch status summary update (2026-12-17)

- Show four tiles: `Pieces` (tooltip `Total quantity across all designs`), `Ready` (`X of Y` designs), `In progress`, and `Not started`. Ready + In progress + Not started equals the design count. Tiles sit in one row and fall back to a 2 by 2 grid when the batch panel is narrow.
- A design stays `Not started` until someone edits it. Opening or viewing a design, or reloading the batch, must not move an unsaved, unedited design to `In progress`.

### Production Batch selected-item actions (2026-10-14)

- Each Production Batch queue row must include a checkbox for selecting that individual batch item.
- The queue column's ellipsis menu must include a section named `Selected Items`, with `Mark as Complete`, `Skip`, and `Remove from Batch` actions that affect only checked items.
- Place `Selected Items` directly above `Danger Zone` in the Production Batch menu and omit the menu's `Import` section. Label the header checkbox `Select All`; its selection scope remains the currently displayed rows.
- `Mark as Complete` must apply the same item-level production completion behavior as `Complete Production Batch`, scoped to the checked items, preserving unchecked items in the active batch.
- Saving a design must display its saved readiness status as `Ready` instead of `Complete`. Durable order-item production completion remains a separate lifecycle state.
- Approved selection behavior: the header checkbox selects all currently displayed batch rows and shows an indeterminate state for partial selection; checkbox changes do not open a different editor item; selected actions are disabled with no selection; selection survives ordinary queue rerenders but clears on batch change and successful action.
- Approved action semantics: completion marks checked order items complete and ends their active batch memberships; skip marks checked open order items skipped and ends their active memberships; removal ends checked active memberships without deleting order items or designs or changing their durable lifecycle status. Already-complete items retain completion when skipped, consistent with existing lifecycle rules.
- Approved operation behavior: confirm the selected count and consequences, warn about selected designs that are not Ready/Exported or lack export-ready geometry before completion, execute each bulk mutation transactionally, preserve edits and selection on failure, and use the app-wide working/result/error dialogs with keyboard focus recovery.
- Selected-action success must reconcile remaining membership from the server while keeping local drafts for surviving items. If another operator removed an unchecked item with unsaved edits, retain its draft for the current browser session, explain how to recover it by adding the item back from Orders, and normalize abandoned analysis requests on recovery.
- Pause background batch autosave during selected-item mutations. If newly added designs have not yet been persisted, ask the operator to save them before retrying rather than replacing shared membership from a stale full snapshot.

## ShipStation packing slip batch identification — November 14, 2026

- Provide `Tag Batch in ShipStation` in the Production Batch ellipsis menu under Batch Output.
- On explicit request, reconcile the app-owned `Current Production Batch` ShipStation tag against the saved entire current batch, regardless of item selection or design readiness; remove stale memberships while preserving unrelated tags.
- Tag each matching whole order once. The user accepts printing whole-order packing slips when only some items are in production.
- Use stored ShipStation shipment identities where available and exact order-number matching otherwise. Report missing or ambiguous matches instead of guessing.
- Load membership server-side under the authenticated workspace. Keep credentials and upstream customer data server-side.
- Show immediate working feedback, prevent duplicate submissions, preserve pending edits, restore menu focus, and report counts, unmatched order numbers, and sanitized partial failures before printing.
- On success, instruct the operator to filter by `Current Production Batch` in ShipStation, select the matching orders, and print packing slips. Tagging must not purchase labels or change shipping/lifecycle status.

### ShipStation tag cleanup on production completion — November 14, 2026

- Completing the whole production batch must first remove Current Production Batch from tagged ShipStation shipments, including processing and shipped/label-purchased shipments, while preserving other tags and the reusable tag definition.
- Verify authenticated saved-batch ownership before cleanup, finish tag discovery before deletions, and do not complete the database batch when cleanup fails. Keep the active batch and saved designs available for retry; clearly explain that partial tag removal may have occurred.
- If database completion cannot be confirmed after cleanup, explain that tags were removed and direct the operator to refresh and check completion status before retrying.
- Completion confirmation, working feedback, and success result must mention cleanup and show the number of tags removed. Selected-item lifecycle behavior is preserved; its ShipStation synchronization follows the membership-removal rules below.

### Automatic ShipStation tagging for batch additions — November 15, 2026

- After successful saved membership additions, automatically reconcile the Current Production Batch tag in ShipStation. Cover single order items, selected/checked whole orders, and clipboard imports into Production Batch. Importing into Orders alone must not tag shipments.
- Reuse server-side authenticated saved membership and existing matching/deduplication behavior. Skip no-op additions and do not tag after failed database mutations.
- Keep successfully added items in the batch if ShipStation tagging fails or has unmatched/ambiguous orders. Return and display a clear partial-success warning with order identifiers and instructions to run Tag Batch in ShipStation; never imply the additions failed or silently claim all tagging succeeded.
- Include tagging in working feedback and show tagging counts/status in add/import completion. Preserve drafts, selection behavior, and membership refresh independently of external tagging success. Retain manual tagging for recovery and completion-time tag removal.

### ShipStation tags when items leave production — November 16, 2026

- Automatically reconcile Current Production Batch tags after items are removed, explicitly including the trash-can action, selected Remove/Skip/Mark as Complete actions, and Orders skip actions that remove active membership.
- Reconcile authenticated saved remaining membership. Keep an order tagged while any item of that order remains in the batch; remove its tag after its final item leaves. Empty batches clear the app-owned tag, preserving other tags and the reusable definition.
- Preserve successful removals when external tagging fails, show clear partial-success warning details, and keep remaining drafts intact. Failed database mutations must not trigger tag synchronization.
- Provide immediate working feedback for trash removal, prevent duplicate submissions, report tag sync outcomes, and restore appropriate keyboard focus.
- Allow manual Tag Batch in ShipStation recovery for an authenticated empty batch, clearing stale tags with a clear empty-result message rather than packing-slip instructions. Invalid/missing snapshots must never be interpreted as an empty batch.

### ShipStation tagging performance — November 17, 2026

- Tagging must not read the full ShipStation shipping history. Order discovery reads pending shipments, tagged shipments, and (for order-number matching or unresolved IDs) processing shipments.
- Label-purchased shipments are read only as a fallback when a batch order is still unresolved after the active statuses, and only for shipments created within the last 90 days. Assumption: an order in the current production batch with a purchased label was created within that window.
- When an order number matches an active (pending, processing, or already tagged) shipment, that match wins over label-purchased history; ambiguity is still reported among active shipments.
- Automatic sync after removals only reads tagged shipments and removes the tag from shipments that no longer match any remaining batch order (by stored shipment ID or order number). It does not add missing tags; use Tag Batch in ShipStation for a full reconciliation.

## 3D printed production — December 13, 2026

The business also sells 3D printed keychains. Their layout is fully automatic (the `keychain-generator` project: name, Christmas tree, ghost with/without bow, bat, nurse RN/MA, and PT designs), so they need no designer. They need their own production batch, separate from the laser-cut acrylic batch, whose output is STEP files for Bambu Studio instead of SVGs for LightBurn.

### Batches and navigation

- There are two production batches with their own pages. The current `Production Batch` workspace is renamed `Acrylic Batch` (SVG output, current designer workflow). A new `3D Printed Batch` workspace (STEP output, no designer) uses a layout similar to the current Production Batch page, with its own bookmarkable URL and left navigation entry.
- The operator selects 3D printed order items and adds them to the 3D Printed batch. Completing, skipping, and removing items work as they do in the acrylic batch.
- Batch membership in either batch uses the existing `Current Production Batch` ShipStation tag automation; no separate 3D tag is needed (the operator builds ShipStation filters from the production tags).

### Production method

- ShipStation tag `Laser Cut Acrylic` means acrylic; tag `3d Printed` means 3D printed. Tags apply to whole ShipStation orders, so an order with items of both kinds cannot be resolved by tag alone.
- Each listing (by listing ID or SKU) can be mapped to a production method. The app uses the order's ShipStation tag when it unambiguously determines an item's method, uses the listing mapping when the tag cannot (for example, both tags or a mixed order), and asks the operator when neither settles it.
- The Orders workspace shows each order's ShipStation production tag. An order with no production tag shows a warning indicator.
- The Import button also re-checks ShipStation for orders that had no production tag, so the operator can add a missing tag in ShipStation and press Import again to pick it up.
- Both Etsy and Amazon orders can be 3D printed.

### 3D designs

- The 3D Printed Batch editor lets the operator choose the 3D design (listed as `Keychain - Name`, `Keychain - Nurse (RN)`, `Keychain - Nurse (LVN)`, `Keychain - Nurse (MA)`, `Keychain - DR`, `Keychain - PT`, `Gift Tag - Christmas tree`, `Gift Tag - Ghost with bow`, `Gift Tag - Ghost without bow`, `Gift Tag - Bat`, `Badge Reel - Nurse Stethoscope`; the product-type prefixes were added December 14, 2026, and the saved design keys did not change) for the selected item, and save that choice against the item's listing ID or SKU so later orders for the same listing use it automatically.
- Some listings let the buyer pick a `Title` (RN, LVN, ...), which decides the 3D design. The item card shows `Title: <value>` under the design name when an Etsy variation or personalization field is labelled `Title`. A design chosen on such an item is saved for that listing and title (key `<listing key>#title:<lowercase title>`), so orders for other titles of the same listing keep their own design; a listing-wide choice still applies to titles without their own. A `Title` answer is never used as the name to print.
- Nurse (LVN) (added December 13, 2026) uses Somekind, like the RN, reading bottom to top up the stem of the L. Its template is the operator's `LVN.step` turned face-up with the sample name (JARED) cut off; the name size (14.47 mm) and position were measured from that sample name, and the app rebuilds JARED to within 0.001 mm of it. Longer names shrink to fit the stem. This design exists only in the app, not in the Python generator.
- Keychain - DR (added December 27, 2026) is the letters DR with a raised stethoscope on the leg of the R. Its template is the operator's `DR.step` (modelled standing on its edge) turned face-up with the sample name cut off. The name is Somekind, reading bottom to top up the stem of the D. The sample holds SINCLAIR-PARRIS on two lines, so on this design a name with a space or hyphen is split there onto two lines (the hyphen stays on the first line) whenever that prints larger letters than one line would; two lines use the sample's size (8.21 mm font) and spacing (6.1 mm). Other names go on one line, starting at the LVN name size (14.47 mm, an assumption, as the sample has no one-line name). Both shrink to fit the stem. The app rebuilds the sample to within 0.02% of its volume. This design exists only in the app.
- Badge Reel - Nurse Stethoscope (added December 14, 2026) is a stethoscope-and-heart badge reel face. Its template is the operator's `Nurse Badge Reel - RN.step` (modelled standing on its edge) turned face-up with the sample text (RN) cut off; the stethoscope stays raised. The name is Barn House, centred inside the heart where RN was, at RN's size (26.85 mm font, 16.57 mm tall ink) and shrunk to stay inside the heart, 1 mm clear of the tubing. The app rebuilds RN to within 0.01% of the sample's volume. This design exists only in the app.
- The name comes from the item's personalization field, used as entered. There is only one name per item.
- 3D designs, their fonts (Retro Groovy, Barn House, Somekind) and their blank STEP templates are fixed files in the app. Adding a new 3D design is a code change; there is no upload flow for 3D design fonts or templates.
- A name that does not fit even at 20% size, or that uses a character the font lacks, shows a warning on the item. The operator can correct the name and rebuild. Other items in the batch still build.
- The batch list shows the name only; cards have a popup 3D preview (see the page layout below) but no inline preview image.

### Bambu Studio 3MF and STEP output

- No new paid infrastructure. Decision (December 13, 2026): 3D model generation runs in the operator's browser on OpenCascade's WebAssembly build (replicad), not on Vercel. The keychain generator is ported to JavaScript in this repo, with geometry kept separate from UI code so the same module runs in Node unit tests.
- The Python `keychain-generator` output is the reference for the port: tests build a set of names per design and compare final font size, solid count, bounding box, and volume with the Python results. New designs are added in this app going forward; the standalone tool is expected to be retired once the port matches.
- Primary output (December 14, 2026): Bambu Studio `.3mf` project files built in the browser for the operator's Bambu Lab X1 Carbon (`0.20mm PLA Ironed` profile, Supertack Plate, prime tower off, settings preserved in `public/keychains/bambu-project-settings.json` from the operator's reference `Plates.3mf`). Downloads are available for the whole batch (`Download Batch 3MF`, primary left-column button) and per order (`Download Order 3MF`, primary order-header button). Batch STEP zip download remains available in the left-column `⋯` tools menu, and per-item single STEP file downloads remain on each item card.
- Color grouping, AMS slot assignment, and Layer 16 filament switch:
  - All 3D designs have a 3 mm backing and 2 mm raised features and switch colors at Layer 16 (`top_z = 3.2 mm` at 0.20 mm layer height) via `Metadata/custom_gcode_per_layer.xml`.
  - AMS slots are fixed as: `White` → Slot 1, `Black` → Slot 2, any other backing color → Slot 3, any other text color → Slot 4 (exact case-insensitive matching for `White` and `Black`; if backing and text are the same color, both use the same slot and no Layer 16 switch is added).
  - Items and all of their `copies` are grouped by `(backingColor, nameColor)` and automatically packed onto 256 × 256 mm X1C plates (staying clear of the front flow-calibration area, outer edges, and front-left filament cutter exclusion zone, with 6 mm spacing between parts). Multiple copies of the same item share one mesh inside the `.3mf`.
  - Each plate is named `<Backing Color>, <Text Color>` (e.g., `Black, White`, `Red, White`), with ` (1 of N)` suffixes when one color combination spills across multiple plates.
- Models are built when a download is requested, not when items are added to the batch, and are not stored.
- Quantity greater than 1 produces that many copies placed on the `.3mf` plate (and that many separate STEP copies when downloading STEP files).
- STEP file names include the order number, design, name, and colors. Some listings give only a color; others give a name color and a background color. When a name color is given, the other color is the backing color. When no name color is given, the color is the backing color and the name color is white. A name color is read from an Etsy variation or Amazon customization field labelled like `Name Color`, `Text Color` or `Letter Color`; a backing color from one labelled like `Backing Color`, `Background Color` or `Border Color`; otherwise the order's color is the backing. (Note: this differs from the acrylic default, where a backing color containing `white` gets black text. The 3D rule is implemented as stated, white name on every backing, until the operator says otherwise.) Example: `4241446592_bat_Raelynn_White-on-Black_copy-1-of-2.step`.
- Browser builds show a working dialog with per-item progress, prevent duplicate runs, and report failed items in an error dialog without losing the rest of the batch.
- Browser STEP files are AP242 (the Python tool writes AP214); Bambu Studio imports them (checked December 13, 2026).

### 3D Printed Batch page layout

- On screens wider than 820 px, the order list and the open order each scroll by themselves. Picking an order keeps the list in place and shows the new order from the top. On phones the whole page scrolls (December 27, 2026).
- Left column: page title with a `⋯` tools menu containing `Batch` (`Download Batch STEP Files`, `Tag Batch in ShipStation`), `Selected Orders` (`Mark as Complete`, `Skip`, `Remove from Batch`), and `Danger Zone` (`Complete Batch`) that closes when clicking outside or pressing Escape, count tiles (orders, pieces ready, items needing attention), a full-width `Download Batch 3MF` button, an order search box, a `Select All` selection bar showing the selected order count, then order rows. Each row has a selection checkbox on the left alongside the order button showing the order number, a `Ready` or `⚠ needs attention` mark, the buyer, and one line per item (design · name, ×copies).
- Selected-order actions (December 14, 2026): match the Acrylic Batch selection behavior for the 3D Printed Batch order list. Checking/unchecking rows or `Select All` (which scopes to currently visible search-filtered orders and shows an indeterminate state for partial selection) does not switch the open order in the editor; selection survives search and rerenders, clears on batch change or successful selected-order action, and is preserved along with unsaved name edits on failure or cancel. `Mark as Complete`, `Skip`, and `Remove from Batch` are disabled when nothing is selected, ask for confirmation (warning if any selected items still need attention before completing), mutate all items in the checked orders transactionally with ShipStation tag reconciliation, report pending/success/warning/error states in the shared operation dialog, and restore keyboard focus to the `⋯` menu toggle.
- Right editor: order number and buyer with `Download Order 3MF` as the primary header button and a `⋯` order tools menu holding `Download Order STEP Files` (when the order contains more than one design item, downloading a zip of all STEP files for the order), `Mark Complete`, and `Remove from Batch`. The `⋯` menu closes when clicking outside or pressing Escape. One card per item, capped at 1100 px wide so it stays readable on big monitors. The card is headed by the listing image with the bold listing title to its right and a copies badge; beneath the title, a "Title" line appears only when the buyer chose a Title option on the order (it is never filled from the operator's design choice). Fields in a row: 3D design (with its 3D snapshot and `View 3D` beneath the dropdown), name to print with `Save Name`, name and backing colors (with their resolved AMS slot hint). Below, each file row shows the design file name as read-only text with two download buttons: `Download 3MF` (a single-design Bambu Studio `.3mf`) and `Download STEP` (that single `.step` file). Choosing a 3D design saves without a success popup (the card shows the result); a failed save still shows the error dialog. The cards stack on narrower editors. (Layout updated December 14, 2026.)
- Every STEP file name on a card is a download button for that single file (no zip), with the same working and error dialogs as the zip downloads.
- 3D preview (December 14, 2026): each card has a `View 3D` button that opens a popup viewer (rotate, zoom, pan, `Reset View`) showing the keychain built from the design and the name typed on the card, so a corrected name can be checked before saving. The popup notes when the typed name is not saved yet (downloads still use the saved name), shows the model's size in millimetres, and shows build errors in red in the popup. The model shows in one neutral color because the STEP is a single solid; filament colors are assigned in Bambu Studio. Previews are not shown inline on cards, since each would need its own build and WebGL view.
- The viewer uses three.js and loads only on the first `View 3D` click, so it adds nothing to page load. The keychain worker keeps the last six built keychains, so viewing and then downloading the same keychain does not rebuild it.
- Card pictures (December 14, 2026): each card shows the listing image, as the acrylic design page does (Etsy/Amazon 75x75 listing image; a placeholder when there is none), and a still snapshot of the 3D design saved for the listing (the "linked" design; a placeholder when none is chosen). The snapshot is a prebuilt picture per design with the sample name "Sarah", not the order's name, so it costs one small image and no 3D engine on page load; clicking it opens `View 3D` with the card's name. Regenerate the pictures with `node tools/render_keychain_snapshots.mjs` after adding or changing a design (writes `public/keychains/snapshots/<design>.webp`).

### Implementation (December 13, 2026)

- Batches: `production_batches.kind` is `acrylic` or `printed`. The acrylic batch is still the newest acrylic batch row; the app creates one `3D Printed Batch` row per workspace on first use. The acrylic page keeps its `/production-batch` URL; the 3D page is `/3d-printed-batch`.
- Shared batch tag: both batches use `Current Production Batch`. Tag reconciliation for one batch also counts the other batch's orders, and completing a batch removes the tag only from orders that are not in the other batch.
- Production tags: `order_items.production_tags` holds the production-method tags read from ShipStation (null: not checked yet; empty: checked, no tag). Import looks up open orders that are not settled by exactly one tag, reading only shipments tagged `Laser Cut Acrylic` or `3d Printed` created from 14 days before the oldest such order (at most a year back).
- Listing mapping: `listing_production_methods` keyed by `sku:<Amazon SKU>` when present, otherwise `listing:<listing id>`, with the method and the 3D design. Choosing a design on the 3D page saves it for the listing as 3D printed.
- The Orders page has a `Type` column (method from tag, else listing mapping; `⚠ No tag` or `⚠ Both tags` warnings) and a `Type` filter next to `Batch`: `All`, `Laser Cut Acrylic`, `3D Printed` (orders with at least one item of that type), `Needs Tag` (an item not tagged with exactly one production tag, including not yet checked) and `Unknown` (an item with no tag and no listing method). The filter runs in the database (`list_workspace_order_summaries` `p_type_filter`, migration `20261214015928_orders_type_filter`) so it covers every page of orders, and the batch column says which batch an order is in. `Add Checked to 3D Printed Batch` adds orders to the 3D batch; either add asks before adding orders whose tag or listing says the other method.
- A corrected keychain name is saved on the order item (`order_items.keychain_name`); blank goes back to the personalization name (the first line of the order's design text).
- Engine files: the browser loads replicad, OpenCascade WASM, GEOS WASM and opentype.js from `/node_modules/...` (copied into the static build), and templates and fonts from `/public/keychains/`. Builds run in a Web Worker, one at a time.
- Parity tests: `tests/unit/keychain-designs.test.js` builds 25 names across all eight designs and matches Python's font scale (exact shrink step, including Sophie on the bat), bounding box, and volume. Reference values come from `tools/keychain_reference.py`. Barn House stores some glyph outlines one font unit off their side bearing; the port shifts outlines to the side bearing as fontTools does.

### How the browser approach was chosen

STEP generation measurements (December 13, 2026, operator's Windows PC): 5–9 s per keychain including about 2.5 s of CadQuery startup; STEP files are 1.4–4 MB each, so downloads must come from Supabase Storage, not through a function response (4.5 MB limit). Vercel Python functions may be up to 500 MB uncompressed; the no-VTK OCP build (`cadquery-ocp-novtk`) is about 249 MB unpacked on Linux.

Vercel preview test (December 13, 2026, throwaway branch `spike/keychain-vercel-test`, never merged): all eight keychain designs built inside a Vercel Python function. Findings that the production implementation must carry over:
- Use `cadquery-ocp-novtk` and vendor the pure-Python `cadquery` package with no dependencies installed; replace the VTK and casadi modules CadQuery imports at startup with placeholders. A full CadQuery install (VTK, casadi, scipy, numba) does not fit.
- OCP's display modules link `libGL.so.1` and `libX11.so.6`, which Vercel's runtime lacks. Ship tiny placeholder libraries (compiled for Amazon Linux 2023) and load them before importing OCP.
- The dependencies are about 384–422 MB. The test deploy that worked used Vercel's Large Functions mode (`VERCEL_SUPPORT_LARGE_FUNCTIONS=1` plus Fluid compute), which installs dependencies when a function starts (about 1.5–2.5 s on a cold start). Whether a single install also fits the standard 500 MB Python limit without Large Functions was not tested. All Python functions share one dependency set, so the existing SVG export and analysis functions would also take that cold-start cost unless the keychain function is separated.
- The repo currently has both `requirements.txt` and `pyproject.toml`, and Vercel installed both (for Python 3.12 and 3.14), doubling the Python bundle. Keep only `pyproject.toml`.
- Measured build times on Vercel (warm): nurse RN/MA and PT about 1–1.3 s; name 4.3 s; ghost 4.7–7.8 s; Christmas tree 3–8 s; bat 9.4–10 s. Cold start adds about 1.4 s import plus dependency install. STEP files are 1.1–3.8 MB.


Browser test (December 13, 2026, throwaway page in the agent scratchpad, not in this repo): the bat design was ported to JavaScript on OpenCascade's WebAssembly build (replicad with replicad-opencascadejs, opentype.js for text layout, Clipper for 2D fit checks) and run in the in-app browser. Findings:
- For Christopher, Raelynn, Jo, Wyatt, Mary Ann and Alexandria it matched Python exactly: same final font size, volume within 0.01 mm³, same 97.28 x 63.15 x 5 mm box, one solid. Sophie fit one shrink step larger in the browser (93.2 px vs 92.3 px); at 93.2 px Python's letters overhang the allowed area by 0.0045 mm, so it is a micron-level boundary difference, most likely from how the template outline is sampled. Using GEOS (the library under Shapely, which has a WebAssembly build) and Python's sampling would be the way to get exact parity.
- Letters must be fused with each letter as its own tool (OpenCascade `BRepAlgoAPI_Fuse` with a tool list), like Python's `blank.fuse(*letters)`. Fusing a compound of letters leaves overlapping letters unmerged (3 solids, less volume), and fusing one letter at a time is about 3x slower.
- Warm build times on the operator's PC: 0.4–3.6 s per bat keychain (Python on Vercel: 9.4–10 s). First load: the engine is 21.9 MB (7.0 MB gzipped), cached after the first download, and starts in about 0.25 s; loading the bat template and working out its region takes about 0.3–0.4 s once per session.
- The browser's OpenCascade 8.0 writes STEP AP242; Python's OpenCascade 7.9 writes AP214. Both are single-solid millimetre files. The operator imported a browser-made file into Bambu Studio without problems.

## Orders page Auto Batch — December 16, 2026

- The Orders page header has an `Auto Batch` button. It works on the checked orders only (changed the same day from all open orders, at the operator's request): each open item of a checked order that is not already in the acrylic batch or the 3D Printed batch goes to the batch for its production method (ShipStation tag first, then the listing's saved method, as in "Production method" above). The button is disabled until at least one open order is checked, and the checks are cleared from the orders it handled.
- Items are sorted per item, so an order with acrylic and 3D printed items lands in both batches.
- Items with no production method (no tag, or both tags with no listing method) are skipped and listed by order number in the summary so the operator can fix them and run Auto Batch again.
- Before adding anything, Auto Batch checks whether either batch it would add to already holds items. If so it shows a warning naming the batch and its item count, and continues only after confirmation. A batch that would get nothing added is not checked.
- When done, a summary dialog shows the orders and items added to each batch, the skipped orders, and the ShipStation tagging result (both batches are tagged with `Current Production Batch`, as for manual additions).
- The server re-plans when it runs, so an item added elsewhere between the check and the run is not added twice.
- The Orders header shows `Import` as the visible button and `Paste` in the Orders tools (ellipsis) menu under Import (swapped December 16, 2026).
- The Orders, Acrylic Batch, 3D Printed Batch, and Dashboard headers each include a compact icon-only `Refresh` button (`#refreshOrdersButton`, `#refreshAcrylicBatchButton`, `#refreshPrintedBatchButton`, `#dashboardRefreshButton`) directly after the page heading so operators can pull fresh database state when switching computers or after background updates. All Refresh buttons perform a full refresh of workspace data—reloading the batch session, Orders list and selected order detail, Acrylic Batch snapshot, 3D Printed Batch snapshot and listing production methods, presets/size guides, workspace fonts, and any loaded Dashboard metrics, fixed designs, or listing drafts—rather than refreshing only the active page. Clicking Refresh confirms before discarding unsaved batch edits when present, immediately shows the shared working dialog (`Refreshing Data`), disables all Refresh buttons to prevent duplicate clicks while pending, preserves active search/filters/sort/selection/checked items where still present, closes the working dialog on success, and transitions to the red dismissible error dialog with retained inline error context and focus restoration to the clicked Refresh button on failure (expanded to full refresh across all pages December 17, 2026).
- On the Orders page Order Workspace header, imported Etsy and Amazon order numbers render as external marketplace links (`target="_blank" rel="noopener noreferrer"`) to the corresponding Etsy sold-order page or Amazon Seller Central order page, matching the Acrylic Batch and 3D Printed Batch order links; manual or malformed order numbers remain plain text (added December 17, 2026).

## Scheduled Background Jobs

### Scheduled Order Import (Added December 16, 2026)

- A Vercel Cron Job runs every 10 minutes (`*/10 * * * *`) against `/api/cron/import-orders` (hosted on Vercel Pro with `maxDuration: 300`, authenticated via `Authorization: Bearer <CRON_SECRET>` using constant-time comparison and failing closed when `CRON_SECRET` is unset).
- For each workspace, the scheduled job refreshes ShipStation stores and executes the server-side steps in sequence, with fault isolation so a failure or skipped state in one step does not prevent subsequent steps from running:
  1. Trigger a ShipStation v1 store refresh (`POST https://ssapi.shipstation.com/stores/refreshstore` using `SHIPSTATION_V1_API_KEY` + `SHIPSTATION_V1_API_SECRET`, and optional `SHIPSTATION_V1_STORE_IDS`, skipping cleanly when v1 credentials are not configured) so newly placed Etsy and Amazon orders are pulled into ShipStation.
  2. Etsy order import (`createEtsyImportService`, running while ShipStation refreshes asynchronously, and skipping cleanly when Etsy is disconnected, marked `reconnect_required`, or locked by an in-progress import).
  3. Wait (with a bounded timeout) for the ShipStation store refresh to settle via `GET /stores/getrefreshstatus`, then run Amazon order import via ShipStation (`createAmazonImportService`, skipping cleanly when ShipStation is unconfigured or locked by an in-progress import).
  4. ShipStation production-method tag refresh (`refreshOrderProductionTags` for `Laser Cut Acrylic` and `3d Printed`).
  5. ShipStation `"Glue Needed"` auto-tagging (`applyGlueNeededShipStationTags`, added December 17, 2026): inspects active (`pending` and `processing`, non-cancelled) ShipStation shipments against workspace `order_items` and ShipStation item options and adds the `"Glue Needed"` tag whenever any item has a badge reel type containing `"heavy duty"` (case-insensitive, spaces or hyphens) or a color containing `"mirror"` (case-insensitive, across backing color, text color, and color/pattern variations), skipping already-tagged shipments and never removing existing tags.
  6. Check open Amazon orders for missing customization (see Amazon Alerts).
- Both Etsy and Amazon scheduled imports reuse the workspace's preset snapshot, fonts, font aliases, and existing Postgres 10-minute concurrency leases so scheduled runs never collide with manual `Import` button clicks.
- Headless scheduled imports run with `userId: null`; `import_amazon_order_items` permits `p_user_id IS NULL` for `service_role` calls while continuing to enforce workspace membership whenever a non-null `p_user_id` is provided.
- Each workspace run records a sanitized summary row (`job_name`, `workspace_id`, `status`, `started_at`, `finished_at`, `duration_ms`, `summary_json`) in `public.background_job_runs` as a non-fatal audit log.

### Scheduled Listings Refresh (Added December 23, 2026)

- A third Vercel Cron Job runs hourly at 25 minutes past (`25 * * * *`) against `/api/cron/refresh-listings` (`maxDuration: 300`, authenticated with `CRON_SECRET`). It does what `Refresh` on the Listings page does: it only reads ShipStation, Etsy, and Amazon and saves the results. The minute keeps it apart from the order import and sales sync, which share the same service limits.
- If a service fails, its last results stay, and the page shows the error and the time of the last good check. Each refresh also raises listing alerts (see Amazon Alerts). Each run is logged in `public.background_job_runs` as `scheduled_listings_refresh`.

### Sales Metrics Sync & Business Dashboard (Added December 16, 2026)

- A second Vercel Cron Job runs hourly (`0 * * * *`) against `/api/cron/sync-sales-metrics` (`maxDuration: 300`, authenticated with `CRON_SECRET`) to maintain a store-wide sales ledger in `public.sales_orders` and `public.sales_order_items` (coordinated by a `public.sales_sync_state` concurrency lease and logged in `public.background_job_runs`).
- Headline **Revenue** is defined as **Item Subtotal** (product sales minus item/coupon discounts, excluding shipping and sales tax). Shipping, discounts, tax, grand total, and refunds/cancellations are also stored on `sales_orders`. Canceled and refunded orders are excluded from active revenue/order/unit totals and reported separately under **Cancellations & Refunds**.
- Etsy sales sync reads shop receipts (`GET /shops/{shop_id}/receipts`); Amazon sales sync reads Amazon store orders from ShipStation v1 (`GET /orders`). Incremental hourly runs use a rolling 14-day lookback to pick up late shipments, cancellations, and refunds; `mode=backfill&since=2026-01-01` (and `npm run sales:backfill:2026`) backfills all of 2026.
- A top-level **Dashboard** workspace (`/dashboard`) appears directly below **Orders** in the left navigation bar while keeping **Orders** as the default initial screen.
- The Dashboard workspace shows Date Range presets (`Today`, `7D`, `30D`, `This Month`, `YTD`) plus a `Custom` interactive date range picker popover (two-month calendar with range click/hover preview, quick-select presets for `Yesterday`, `Last Month`, `Last 90 Days`, `This Quarter`, and `Last Quarter`, synchronized start/end date inputs with inline red validation, Escape/outside-click dismissal, automatic 2-hour/daily/weekly/monthly chart bucketing, and matching prior-period comparison), Marketplace filter (`All`, `Etsy`, `Amazon`), a header Refresh button matching the Orders page refresh icon with working/error dialogs and focus restoration, 5 KPI cards (`Item Revenue`, `Orders`, `Units Sold`, `Avg Order Value`, and live `Open Queue`), an interactive stacked trend chart (`Revenue` / `Orders` / `Units`), `Channel Mix`, `By Production Line` (`Laser Cut Acrylic`, `3D Printed`, `Unclassified / Other`), sortable `Sales by SKU`, and `Fulfillment & Sync Health` (live ship-by urgency, cancellations/refunds, and scheduled background job status).
- `Sales by SKU` lists every product sold in the selected period, with no limit on how many, and shows each one's SKU under its title. An Etsy listing with no SKU shows its Etsy listing ID, which is the SKU ShipStation uses for it. Figures come from the sales ledger, never from a second pull of Amazon sales, so they agree with the KPI cards. (Operator approved December 24, 2026.)

### Amazon Alerts (Added December 24, 2026)

- `Alerts` (`/alerts`) sits below `Orders` in the left navigation with a count of open alerts. On phones a bell with the count shows in the top bar while there are any. Alerts are in the app only; email is a later step. Everything here only reads from Amazon and ShipStation.
- Listing alerts compare each Amazon refresh, hourly or manual, with the one before it. A listing raises an alert when it stops being buyable, stops appearing in search, gets a new problem, or is no longer in the account. Problems that already existed when alerts were added do not raise one, nor do new listings, Amazon suggestions, or the entry that groups variations. A missing listing counts only when every Amazon listing was read.
- Each change raises one alert, not one per hour. It clears when the problem ends, and a later repeat raises a new one. `Dismiss` hides it for as long as that problem lasts. Alerts are saved before the refresh results, so a failed save is found again next time.
- Order alerts cover open Amazon order items that lack something their design needs, checked after every import. The `Customization type` decides what that is (operator, December 24, 2026):
  - `No customization` never raises an alert.
  - `Choices only, such as color` raises one when the buyer's choice is missing. Any choice counts.
  - `Color and text` raises one when the color or the text is missing.
  - `Not set` works like `Color and text`, because a needless alert costs less than a wrong product.
- The color is the order's stored color, or a color choice in Amazon's customization file under another name. When each color is its own Amazon SKU (Disco Ball), `Color and text` uses the SKU's color. `Choices only` still needs something the buyer picked, such as a reel type; a design whose buyers pick nothing beyond the SKU is `No customization`.
- The alert and the order say what is missing. Both clear when it is filled in, and the alert also clears when the order closes. `Dismiss` hides only the alert; the order keeps its flag.
- `Customization type` is on the draft page and on the live Amazon listing page, so listings made outside the app have it too. An order alert offers the types that would settle it. It replaced `Needs personalization` the day it was added: an earlier `Yes` counts as `Color and text` and `No` as `No customization`.
- The setting belongs to the design: a draft and every Amazon SKU matched to the same Etsy listing share it. An Amazon SKU with no Etsy match has its own. Listings shows `No customization` or `Choices only`; the usual `Color and text` is not shown. Nothing is sent to Amazon.
- Alerts are stored in `workspace_alerts` and the setting in `product_customization_settings`.

### To-Do List (Added December 24, 2026)

- `To-Do` (`/to-do`, one item at `/to-do/<number>`) sits below `Alerts` in the left navigation, with a count of the open items the signed-in person has. It is one shared list for the people who use the app and for the Claude projects that work on the business.
- An item has a title, details, a type (`Graphic Design`, `App change`, `General Task`, `Marketing`, `Other`), a priority (`High`, `Normal`, `Low`), a status, someone who has it, files, notes, and a history of every change. `Graphic Design` was called `New design` until December 27, 2026 (operator); the database and the API still call it `new_design`. The database also allows `graphic_design`, which nothing uses (added before the rename was chosen). A graphic design item goes to the Graphic Designer project (it went to the Assistant project until the operator added Graphic Designer on December 26, 2026), an app change goes to the Developer project, a general task goes to the Assistant project (operator, December 27, 2026; `general_task` in the database and the API), a marketing item goes to the Marketing project (operator, December 28, 2026; `marketing`), and `Other` stays with whoever added it. The type picked first on a new item is `Graphic Design`. Changing the type of an item does not hand it to someone else. A general task or marketing item needs approval only when it has a plan.
- Statuses: `New` (nobody has looked at it yet), `Needs your OK` (a plan is written and waits for approval; others see `Needs <name>'s OK`), `Approved`, `In progress`, `Ready to check`, `Done`.
- A plan says what will be done, what is not a good idea, and the risks. Only a person marked `can_approve` in `todo_people` can approve or send a plan back. A Claude can never be marked that way, and the database refuses it too.
- An app change, or anything that has a plan, cannot move to `In progress` or `Ready to check` without that approval. After approval, only the approver may change the title, details, or type; anyone else sends a new plan, which clears the approval.
- Anyone on the list can comment on an item. An open item shows `Comments` with a count and a box to add one, above its files. Each comment shows who left it and when, and can carry up to 10 files, which show under the comment rather than under the item's own files. A comment is saved with all its files or not at all. What was said when something was sent back is a comment too. Changes to the item are listed separately under `History`, closed at first. The API calls a comment a note (`addNote`).
  - Each time an item goes to someone else, a smaller, lighter line among the comments says who handed it to whom and when, in time order (operator, December 27, 2026). It is the saved `Handed this to <name>` change, which stays in `History` too. It is not a comment: the count beside `Comments` leaves it out, and the API still gives it as a change. Other changes show only in `History`.
- Web addresses in comments, details, and plans are links, including in text written earlier (operator, December 25, 2026). The saved text does not change; only its display does.
  - A link to this app shows a short name: a To-Do item's number and title, `Amazon listing <SKU>`, `Listing draft`, or the kind of record or page. Other links show the full address, so people can see where they go. Links with other wording are not offered, because the words could hide the destination.
  - `#` and a number links to that To-Do item when it is on the list, and opens it on the same page. Pasted addresses open in a new tab, so an unsent comment stays where it is.
  - Only `http` and `https` addresses become links. Dashboard and Alerts have no addresses for single records, so they can only be linked as a whole page. Each Amazon Ads page has its own address.
- Pictures and files can be added to a comment, to `Send back`, and to a new item with the file button, by pasting (Ctrl+V), or by dropping them on the form (operator, December 26, 2026). Each one shows before it is sent, pictures with a small preview, and can be removed. A pasted screen capture is named `Screenshot 1.png`, `Screenshot 2.png`, and so on. A paste that contains text, such as cells from Excel, stays text.
- `Send back` needs written words, also when it has files. Its limits are the same as for a comment. With files, the comment is saved first and the status changes after that. If the item changed meanwhile, the comment and files stay, the app says it is not sent back yet, and the next `Send back` uses the saved comment (`commentId` in the API).
- A plan that is sent back goes to `New`, and finished work goes back to `In progress`, both with whoever was working on it. A Claude can mark an item `Done` only if it added the item.
- When a person sets an item to `In progress`, it stays with whoever has it, and that person or Claude counts as the one doing the work, so a later `Send back` returns to them (operator, December 27, 2026).
  - From `Needs your OK` or `Ready to check` it goes to whoever does the work instead, because whoever has it then is only checking it. So does an app change that gets its approval this way.
  - A Claude that sets an item to `In progress` takes it. That is how it claims work.
  - Every change that moves an item to someone else, such as a status, plan, approval, or `Send back`, adds `Handed this to <name>` to the history. Moves made before December 27, 2026 may not have that line.
- Files of any kind can be up to 50 MB. They go straight from the browser to a private Supabase bucket (`todo-files`), and pictures get a small preview. Files are only opened through links that expire.
- `Done` items are hidden in both views each time the app opens. The `Done` heading keeps its count, with `Show` and `Hide` beside it (operator, December 25, 2026). A search or filter counts matching done items there without showing them. The list says so when a filter or search has nothing open.
- An open item that is not needed any more can be closed with `Close, not needed`, whatever its status (operator, December 27, 2026). The box takes an optional reason, saved as a comment, and `Close item` closes it.
  - A closed item is `Done` for every count, filter, and Claude check, and shows with the `Done` items as `Closed, not needed`. `todo_items.closed_by` marks it. Its comments, files, plan, and history stay. Its status cannot be changed until it is reopened.
  - For an item that is `In progress`, the box says that closing does not stop work that has already started, and who to tell.
  - `Reopen` moves it back to `New`, with whoever was working on it. An earlier approval is cleared, so it needs approval again.
  - A person can close or reopen any item. A Claude can close only an item it added, and can reopen it only if a Claude closed it.
  - Items are never closed automatically or deleted, and there is no separate section or column for closed items.
- The list has a list view and a board view, filters, and search. On screens up to 820 px wide, the top is three short rows (operator, December 26, 2026): the heading with refresh and `Add item`; the two filters; and search beside a two-part `List` and `Board` switch. The sentence under the heading is hidden there. An open item replaces the list, with `Back to the list`.
- Opening an item always reads its newest comments and files, also when it was opened before (operator, December 27, 2026). The copy from the earlier look shows right away, with `Getting the newest comments...`, until the new one arrives. If they cannot be read, the item says that what it shows may be out of date and offers `Try again`. An item that stays open does not update its comments by itself every few seconds; the refresh button reads them.
- Two dropdowns with checkboxes filter the list: who has it (everyone on the list, people and Claudes) and status (operator, December 30, 2026). They replaced the row of buttons for `Needs me` and each type.
  - Several boxes can be ticked in each. No ticks means everyone, or any status; the first box clears the ticks. An item has to match both dropdowns.
  - Each choice shows a count that follows the other dropdown. Done items are counted only when a status is picked, or beside `Done` itself. Picking `Done` shows the done items without `Show`.
  - The board shows only the columns of the picked statuses. The picks are not remembered between visits, and adding an item clears them so the new item shows.
- The round-arrow button beside the `To-Do` heading, the same one as on Orders, reads the list again and the comments and files of the open item (operator, December 26, 2026). It keeps the open item, search, filter, view, and anything not sent yet, including attached files. If it fails, the page says so and keeps what it showed. It does not refresh orders or listings.
- A save made from an old copy is refused and the item is reloaded. A failed save or upload keeps what was typed; if only an upload fails, the item is still added once.
- Claude projects use `/api/todo` with their own key (`Authorization: Bearer tfy_todo_...`). The key opens only the To-Do list, and Amazon Ads when `can_prepare_ad_changes` is set (see Amazon Ads). The database holds only its SHA-256, in `todo_people.key_hash`; clearing that field turns the key off. Never put a key in the repository.
  - `GET /api/todo` lists items, `?id=<item id>` gives one with files and notes, and `?content=<file id>` gives a file's content.
  - `POST /api/todo` takes `action`: `create`, `update` (`changes`), `sendPlan` (`plan` with `what`, `notAdvised`, `risks`), `close` (optional `note`), `reopen`, `addNote` (`note`, with optional `files`, each like the one below), and `uploadFile` (`file` with `name`, `type`, `dataBase64`, up to 3 MB). Changes to an item send its `id` and `revision`.
- The app starts a Claude's check of the list as soon as an item needs it (operator, December 25, 2026). The hourly checks stay as a backup.
  - Anything a person does to an item that a Claude then has counts, except a new priority or a removed file. A Claude alerts another one only by handing an item over or adding one for it, and never itself. After Claudes have passed an item back and forth 4 times with no person involved, it waits for the hourly check.
  - The alert goes out 60 seconds after the first edit and covers every edit saved before then. `todo_people.alert_due_at` holds the time of a waiting alert.
  - The alert carries no item text. It only starts that Claude's scheduled task, which reads the list itself.
  - Each task's own token is in the Vercel production settings: `TODO_ALERT_TOKEN_DEVELOPER`, `TODO_ALERT_TOKEN_ASSISTANT`, `TODO_ALERT_TOKEN_GRAPHIC_DESIGNER`, and `TODO_ALERT_TOKEN_MARKETING`. Without its token a Claude gets no alerts. Task ids are in `api/_lib/todo-alerts.js`; a replaced task needs its new id there and a new token.
  - Alerts are sent after the save, in the background. One that fails is only written to the server log and never stops or slows a save. Claude allows 30 alerts an hour for each task.

### Combined Listings Page (Added December 23, 2026)

- The `Listings` workspace (`/listings`) opens on one table of all products. There is no separate Amazon listings page. Rows are active ShipStation products plus every active Etsy listing and every Amazon SKU, because ShipStation only creates a product once an order imports. Each Amazon SKU has its own row.
- On phones each product is a card with labelled values, so nothing needs sideways scrolling.
- Products that are not active on Etsy, not on Amazon, and have no draft are hidden from every filter except `Not for sale`. Nothing is hidden this way until every active Etsy listing has been read.
- ShipStation's product list has no store, photo, or listing status, so Etsy and Amazon status always comes from Etsy and Amazon.
- Decisions from December 23, 2026 (operator approved):
  - `Needs attention` counts only real problems. Amazon's FBA sales forecast (code 101265 with that exact wording) is shown as an `Amazon suggestion` instead. The entry that groups Amazon variations shows `Not sold by itself` and is not flagged for having no stock or offer. Its other problems still count.
  - Each Amazon variation keeps its own row, because each has its own price and stock, and shows its Amazon color.
  - `Match to Etsy` shows each Etsy listing's number, price, SKUs, and a `View` link.
  - Rush Order (1782171036) and Custom Letter Color (4407240760) are add-ons. They show `Add-on, not for Amazon` and are left out of `Not on Amazon`. New add-ons are added in `listing-catalog.js`.
  - `Etsy sold, 90 days` is units on paid and shipped Etsy orders in the sales ledger, counted at each refresh. `Sort by` can put the most sold first. Rows that share an Etsy listing show the same number.
  - A live listing says when its sale price has ended or has not started.
- Columns: product (photo, title, SKU, Amazon color), Etsy, Etsy units sold, Amazon, Amazon price (sale price with the regular price struck through while a sale runs), quantity, and problems. The page has search by product, SKU, ASIN, or Etsy listing ID; filters with counts (`All`, `On Amazon`, `Not on Amazon`, `Drafts`, `Needs attention`, `Changes to confirm`, `Needs matching`, `Not for sale`); `Refresh`; `Download CSV` of the rows shown; and the time of the oldest service check. `On Amazon` shows every SKU in the Amazon account, including ones customers cannot buy right now; drafts not on Amazon yet stay under `Drafts`.
- `Download all details` (operator, December 29, 2026) offers three CSV files, one download each. Every file is read from Etsy or Amazon at that moment, covers all listings whatever the search or filter, and changes nothing. Any signed-in user, the T4U Assistant included, can download them.
  - `Etsy listings`, one row per active listing: title, link, listing ID, SKUs, price, quantity, whether it has options, tags, materials, description, personalization questions, number of photos, views, favorites, units sold in 90 days, created, and last changed.
  - `Etsy options`, one row per choice of each option (reel types, colors, and so on): `On` is Yes when buyers can get the choice in at least one combination, with the lowest and highest price of the combinations that are on, and how many combinations are on. A listing without options has no row here.
  - `Amazon listings`, one row per SKU: title, SKU, ASIN, status, matching Etsy listing, price, sale price and dates, quantity, color, bullet points, description, number of photos, and problems.
  - Private Etsy listings are left out, as on the page. Drafts and ended listings are left out too. Amazon customization choices (reel types there) and Etsy sales and coupons are not available to apps.
  - If a read fails, nothing downloads and an error says why. If a marketplace shares less than everything, the page says the file is not complete.
- `Refresh` reads all three services. If one fails, the page names it, explains the next step, and keeps that service's last results. The first visit refreshes automatically. Results are stored in `listing_catalog_snapshots`. The page also refreshes itself every hour (see Scheduled Listings Refresh).
- The round-arrow button beside the `Listings` heading, the same one as on Orders, only reloads the list from the app's database (operator, December 26, 2026). It never contacts ShipStation, Etsy, or Amazon, so `Last checked` does not move unless the hourly check has run. It keeps the search, filter, sorting, and place in the list. If it fails, the page says so and keeps the list it had. Pointing at either button says what it does.
- `Create Amazon Listing` appears when a product has an Etsy listing but no Amazon listing or draft. It imports the Etsy listing and opens the existing draft editor; nothing is sent to Amazon. Products without an Etsy listing cannot start a draft yet. `Draft, not sent` opens the draft. The draft page shows only that draft, with `Back to Listings`; other drafts are under the `Drafts` filter. It has no Etsy import form or draft list of its own (removed December 24, 2026), so drafts start only from `Create Amazon Listing`. The old import address `/listings/drafts` opens Listings. A notice about the Amazon connection appears above the draft only when Amazon production is not connected.
- The Amazon indicator opens the live listing at its own address (`/listings/amazon:<SKU>`). It shows status, price, sale dates, quantity, problems in Amazon's words, title, bullets, description, images, and attributes, as normal page text. Live text is labelled separately from any saved draft. Customization settings are not available through Amazon's API; the page points to Seller Central. It also has the app's own `Customization type` setting (see Amazon Alerts). `Edit listing` changes it (see Editing Live Amazon Listings).
- Photos on a live listing's page and in a draft's `Gallery review` (operator, December 24, 2026): the pixel size of each photo's full-size file is shown under its thumbnail. Clicking a thumbnail opens the photo full screen, with previous and next buttons, arrow keys, and Escape to close. A photo is never enlarged beyond its real size. Since December 26, 2026 this applies to every picture in Listings: the product list, Match to Etsy, the Etsy photos of a draft, the variations, and the photo and create reviews. The arrows stay within one group of photos, and a small Etsy picture opens its full-size file.
- Matching, strongest first: the operator's saved match, the app draft that created the Amazon SKU, a SKU that is an active Etsy listing's ID (ShipStation uses the listing ID as the SKU when the Etsy listing has none), then an identical SKU. A SKU used by more than one Etsy listing is never matched automatically and is reported as a problem. `Match to Etsy` saves the operator's choice of Etsy listing, or `Not on Etsy`, in this app only (`listing_marketplace_matches`). Nothing changes on Etsy or Amazon.
- Etsy private listings (made for one buyer) are hidden, along with their ShipStation products, including after they sell or end. One stays visible only if it has an Amazon listing or a draft. Etsy stops returning most private listings once they end, so a ShipStation product whose Etsy listing ID Etsy no longer returns in any state is hidden the same way (operator approved December 23, 2026; this also hides regular listings that were deleted). Nothing is hidden as missing when Etsy could not be fully checked. They are not offered in `Match to Etsy`. Order imports are unaffected.
- When Etsy returns a listing without a SKU, SKUs from that listing's past orders in the sales ledger are used.
- A listing Etsy sends without a title is kept, and a refused later page keeps the earlier ones; the page warns when Etsy shares fewer listings than it reports.
- The page lists only active Etsy listings. Sold-out, inactive, and expired ones are read too, only to tell ended listings from ones Etsy no longer has. Reading all of them, with SKUs, needs the `listings_r` permission (editing needs `listings_w` too, see Editing Live Etsy Listings): without it Etsy shares only the first 100 and no SKUs. A shop connected before this permission was requested sees why and a `Reconnect Etsy` button. After the operator approves on Etsy, they return to Listings and it refreshes by itself. Order imports keep working whether or not they reconnect. Ended Etsy listings show as `Not for sale`.
- Amazon's listing search returns at most 1,000 SKUs. The page warns when the account has more.
- A listing that Amazon reports as buyable is shown as `For sale`, not as an error.
- On wide screens the product rows scroll inside the table, so the page header, filters, and column names stay visible (operator, December 23, 2026). On phones the page scrolls, because each product is a card.

### Editing Live Amazon Listings (Added December 24, 2026)

- The operator approved editing live listings from the app, including price and quantity, and wants the T4U Assistant sign-in to be able to create and edit listings.
- `Edit listing` on a live listing's page changes the title, bullet points, description, common details (material, color, theme, recommended uses, subject character, search terms, and similar plain text), regular price, list price, sale price with its start and end dates, and quantity. One listing at a time; no bulk edits. Photos are changed from the draft.
- Only fields that differ are sent. Price, sale, and quantity are merged into what Amazon has, so business prices and handling time stay. Amazon's check-only mode refuses a merge, so the check before Confirm sends the whole attribute as it will be afterward; the real send is still a merge. Text in other languages stays.
- Not offered: price, list price, sale, and quantity on the entry that groups variations, quantity for stock held at Amazon, the details that tell variations apart, and details with a structure the form cannot show.
- `Review changes` asks Amazon to check the new values without saving them, then keeps the change as waiting, with old and new values side by side. Nothing is sent until `Confirm and send`. If the listing changed on Amazon in between, nothing is sent and the change needs a new review.
- Any signed-in user can prepare changes. Only people listed under `Who can confirm` can send them, and the same permission covers creating an Amazon listing and sending photos from a draft. They can give the permission to others, but cannot remove their own. The list starts empty, so the first person is added in the database (`amazon_change_confirmers`). The operator decided that the T4U Assistant sign-in may confirm on its own (December 24, 2026), so both start with the permission.
- The operator does not want lowest and highest price limits (December 24, 2026). The old and new prices shown before Confirm are the check against a mistyped price.
- A sale needs a price below the regular price, a start date, and an end date that has not passed. Clearing the sale price, or `Remove sale`, removes the sale and its dates. The regular price must stay above a sale price that is running or planned. A listing with several planned sales is changed in Seller Central.
- A price or quantity change that offers more than 1 unit of a listing for sale, when it was not selling more than 1 before, needs a tick that its customization was checked in Seller Central, unless its `Customization type` is `No customization`. Offering 1 unit needs no tick, because the customization can only be added after that; the review warns that the unit can be bought before then (operator, December 25, 2026).
- A listing's first price also sends the condition `New`, which Amazon needs. It is shown in the comparison.
- `List price` is Amazon's own "List Price", stored apart from the regular price in `list_price` (operator approved, December 27, 2026). It works on each variation, clearing it removes it from Amazon, and `Price and stock` on the listing's page shows it, with `Not set` when there is none.
  - The app refuses a list price that is lower than the regular price. It never changes a list price because the regular price changed, and there is no bulk fill.
  - The first price sent from a draft, variations included, brings a list price of the same amount, shown in the review. A list price Amazon already has is left alone. If Amazon takes the price and quantity but does not show the list price, the draft's next step is not held up.
  - Amazon decides whether shoppers see it, and expects it to be a price the product really sells at.
- The change log keeps who prepared and confirmed each change, the old and new values, and Amazon's answer. The app reads the listing again after sending, whenever its page opens, and at each hourly refresh, and marks the change `On Amazon` once the new values are there. A send with no clear answer shows `Result unknown` and is never repeated automatically.
- Listings has a `Changes to confirm` filter, and shows the count on each row.
- Stored in `amazon_listing_changes` and `amazon_change_confirmers`.

### Editing Live Etsy Listings (Added December 29, 2026)

- The operator approved editing Etsy listings from the app (To-Do item 59), released in four parts: titles, descriptions, and tags; prices; photos; variations. All four are live. Price, photo, and option changes were tested on a real draft listing first (December 29, 2026): only what was confirmed changed. The rest of a listing is shown as it is on Etsy.
- `Edit Etsy listing` under the Etsy status on Listings opens the live listing at `/listings/etsy:<listing number>`. It works like Amazon editing: `Edit listing`, `Review changes` with old and new side by side, `Confirm and send`, and a change log. One listing at a time; no bulk edits.
- Only fields that differ are sent. A change is live on Etsy right away. Etsy has no check-only request, so the app checks Etsy's documented rules itself: a title of 1 to 140 characters without symbols Etsy refuses, `%`, `:`, `&`, and `+` at most once each, a description that is not empty, and 1 to 13 tags of at most 20 characters. The order of tags does not count as a change.
- The listing is read again right before sending. If it changed on Etsy in between, nothing is sent and the change needs a new review. After sending it is read once more, and only what it then shows counts as `On Etsy`. The page and the hourly refresh check sent changes again. A send without a clear answer shows `Result unknown` and is never repeated automatically.
- Etsy has no undo. The change log keeps the old values, and `Change back` prepares them as a new change with its own review.
- Any signed-in user can prepare changes. Only people under `Who can confirm` can send them. This permission is separate from Amazon's and starts with the people who can confirm ad changes, which is only the operator.
- Editing needs Etsy's `listings_w` permission. A shop connected before it was requested keeps working for reading listings and importing orders, and changes can be prepared; the listing's page explains that Etsy has to be reconnected once before anything can be sent. The app does not ask for permission to delete listings (`listings_d`).
- Not offered: Etsy sales and coupons (Etsy's API has none), SKUs (ShipStation and the Amazon matching use them), personalization questions, and creating, renewing, or deleting listings.
- Options (Etsy's variations): add, rename, and remove an option or its choices, turn a choice on or off, and pick the listing photo shown for each choice. Up to 3 options. The names of Etsy's own options can't be changed.
  - Each combination keeps its price, quantity, SKU, and processing time. A new choice starts with those of the first existing one, except that it gets no SKU when that option sets the SKU, and its price can be entered when that option sets the price. Removing an option is refused when its choices have different prices, SKUs, or quantities.
  - Turning off a choice makes the choices of the other options partly off, since each can no longer be combined with it. The review does not mark those as changes (operator, December 29, 2026). It does mark a choice that ends up off everywhere.
  - Options are sent apart from price and photo changes, because prices and photo links are named after them. If the options changed on Etsy after the review, the change has to be prepared again.
  - The review warns when order import would no longer recognize an option (color, text color, font, badge reel type) or a badge reel type, and when a new choice has no SKU.
  - The inventory from before is kept with the change, so `Change back` also brings back removed choices with their prices and SKUs.
- Photos: add, replace, remove, reorder, and edit alt text (at most 500 characters). A listing keeps 1 to 20 photos, and one change can add at most 10. New photos are JPEG or PNG, up to 10 MB each. They wait in the private `listing-draft-assets` bucket and are deleted there once the change shows on Etsy.
  - Photos are dragged into order (operator, December 30, 2026) the same way as in an Amazon draft, or moved with `Position`. The first photo is the main one.
  - Etsy changes photos one request at a time: new photos and alt texts first, then the final set and order. If that stops partway, the change says that only part of it is on Etsy.
  - Removing the photo that shoppers see for an option gives a warning in the review. Links between the other photos and options are read before and after, and put back if Etsy dropped them.
  - Etsy keeps removed photos, so `Change back` can put them back by their number.
- Prices: one field for the whole listing, or one for each option (or combination) that sets a price on Etsy, whichever the listing uses. Prices are $0.20 to $50,000. A listing whose prices Etsy does not share, or that are not in US dollars, says so and has no price fields. Which options set the price is changed on Etsy.
  - Etsy takes prices only together with every option, quantity, SKU, and processing time of the listing, and replaces all of it. So the app reads all of it again right before sending and sends it back unchanged except for the new prices. If an option that is being priced is gone, nothing is sent.
  - After sending, the app compares everything Etsy has with what was sent. If more than the price is different, the change shows `Not complete` with what differs, and the old inventory is kept with it. A sale in the same moment can cause this for a quantity.
  - When a change has prices and text, prices are sent first. If Etsy then refuses the text, the change shows `Not complete`.
- Stored in `etsy_listing_changes` and `etsy_change_confirmers`.

## Amazon Ads

- Amazon Ads is a section of the menu with its own pages, because one page became too long (operator, December 28, 2026):
  - `Ads dashboard` (`/amazon-ads/dashboard`): whether the ads are changing over time (see below).
  - `Campaigns` (`/amazon-ads`, so older links keep working): the campaigns, with a total row, with their budgets, and the keywords and bids of the picked campaigns.
  - `Search terms` (`/amazon-ads/search-terms`): what shoppers typed, for all campaigns or the picked ones.
  - `Sales by listing` (`/amazon-ads/sales`): all Amazon sales beside the ads.
  - `Search positions` (`/amazon-ads/positions`): where our listings are in Amazon's search (see below).
  - `Ad changes` (`/amazon-ads/changes`): the waiting changes, the limits with `Stop all changes`, and the change log.
  - The pages share the period and the picked campaigns. The other pages show one line with a link while changes wait, and the menu shows their number on `Campaigns` and `Ad changes` from every page of the app, like `Alerts` and `To-Do` (operator, December 30, 2026). Only someone who can confirm ad changes sees that number. The app counts them again when a page is opened or the browser tab comes back to the front, at most every few minutes, without asking Amazon. Opening `Ad changes` reads the waiting changes again.
  - A change made on `Campaigns` is reviewed right there, without leaving the page. When it is not confirmed, it waits on `Ad changes`.
- The Amazon Ads pages (operator, December 23, 2026) show ad spend, ad sales, ACOS, orders, clicks, campaigns, and shopper search terms for the last 7, 14, or 30 days.
- Clicking a campaign shows its keywords and bids, and `Search terms` then lists only its terms (operator, December 27, 2026). Several can be picked, and clicking one again removes it. `Search terms` has the same choice as a dropdown with checkboxes to the right of the search field (operator, December 28, 2026), for every running, paused, or ended campaign; one without search terms says so, because a missing campaign looked like an error. An archived campaign shows only while it has search terms in the period. With none picked, the terms of all campaigns show. The choice stays when the period or the page changes.
- `Campaigns` hides paused campaigns until `Show paused campaigns` is ticked (operator, December 30, 2026). The checkbox says how many are paused and only shows when there are any. Each time the app is opened they are hidden again. A picked paused campaign stays in the table until it is no longer picked or the checkbox is unticked. Ended campaigns always show, and the `All campaigns` row and the daily budget keep counting everything they did.
- Pausing and restarting a campaign and changing its daily budget are approved (operator, December 27, 2026). So is changing the bid of a keyword or other target, and an ad group's default bid. Adding and removing negative keywords is approved too (December 28, 2026). So are creating campaigns, adding keywords and product targets to an existing campaign, blocking products, pausing ad groups and advertised products, and changing the bidding strategy and placement adjustments (To-Do item 44, approved December 28, 2026).
- A new campaign is always created paused, whatever was asked for, and spends nothing until someone confirms a separate restart, which the daily limit covers. Its own budget may not be above that limit, its name must be new, and its products must be SKUs of the shop's own Amazon listings. The review shows everything it will have: budget, bidding, products, keywords with bids, and negative keywords. `Review and confirm all` leaves new campaigns out, because each needs its own review.
- Amazon takes a campaign, its ad groups, its products, and its keywords in separate requests, so part of it can fail. The change then shows `Not complete` with the reasons, and `Finish` sends only what Amazon does not have yet. Product targets are not offered for new campaigns; they can be added afterwards.
- A new campaign can have automatic targeting (To-Do item 51, approved December 28, 2026): Amazon picks the searches and products instead of a keyword list. It is for one small campaign that finds new search terms, and works like other new campaigns: its own review, always created paused. It has no keywords of its own, only negative ones, and the four groups Amazon aims at: close match, loose match, substitutes, and complements. Amazon makes the groups itself a moment after the ad group, so the app waits for them and then sets their bids and turns off the ones the plan leaves out. If they are not there yet, `Finish` sets them later. Afterwards each group's bid, pause, and restart work like a keyword's. Adding keywords or product targets to an automatic campaign is refused. Winning terms are moved by hand: add the keyword to another campaign and block it in the automatic one.
- `Campaigns` shows each campaign's `Date Started` (operator, December 28, 2026): its start date at Amazon, as a Pacific day. A date still ahead says `Not started yet`.
- `Edit` beside a campaign changes its name, start date, and end date (operator, December 28, 2026), with the same review, confirmation, change log, and `Change back`. A name has 1 to 120 plain characters and must not be taken by another campaign.
  - Days are Pacific days, and the last day counts in full. A start date can move only while the campaign has not started; Amazon refuses it afterwards. Amazon also can't take an end date away again, so "no end date" is sent as December 31, 2099, and the app shows any end from 2099 on as no end date.
  - An ended campaign can only get a later end date. Unless it is paused it can spend again right away, so its budget must fit the daily limit.
  - The start and end are one change (`dates`), so both can move together. The page shows a campaign's current name also beside saved results from before a rename.
  - Assumption to confirm with the first real changes: Amazon keeps the moments as they are sent (in UTC) and gives them back the same way. If not, the change log says that Amazon does not show the change.
- Every change is prepared first and shown with its value now and after. Nothing is sent to Amazon until someone confirms it. Only people listed in `amazon_ads_confirmers` can confirm or change the daily limit; the table starts empty, so nobody can until a person is added.
- Waiting changes are one tight table with one row per change (operator, December 28, 2026): campaign, ad group, keyword and its type, what changes, the value now and new, and the last 30 days of results, each with its own header. Each row has `Confirm`, which opens the review, and `Discard`. The reason shows in full below its row. The review of one change shows the same facts as a list. A budget or campaign change also shows the total daily budgets now and after, and the limit. A default bid has no results of its own, so it shows how many keywords use it.
- `Review and confirm all` sends the whole list after one review, and `Discard all` clears it (operator, December 28, 2026). The review counts the changes by kind, shows the budgets after all of them, and lists every bid or budget that more than doubles, with one extra tick for those. Changes with a problem are left out and stay on the list. Exactly the changes that were on screen are sent, lower budgets first, in groups of 10 with progress. Each one is still checked by itself: a value that moved on Amazon, or the daily limit, stops only that change. When Amazon stops answering, the rest is not sent and keeps waiting.
- The app has one daily limit for the budgets of all running campaigns together. It starts at the total of the current budgets. A change that would go over it is refused, both when it is prepared and when it is confirmed. Pausing and lowering a budget are always allowed. More than doubling a budget needs an extra tick.
- A bid must be from $0.02 to $1,000. A keyword without its own bid uses its ad group's default bid. The app shows that amount and marks it `Default bid`, and `Change back` can return a keyword to it. More than doubling a bid needs the extra tick. Bids do not count toward the daily limit.
- Each keyword or other target has Pause and Restart (operator, December 27, 2026). It goes through the same review, confirmation, and change log. Pausing keeps the keyword, its bid, and its results; deleting one is not offered.
- A negative keyword can be added to a campaign or an ad group, or taken off (operator, December 28, 2026, To-Do item 44). It goes through the same review, confirmation, and change log. The review shows what the searches with those words earned in the last 30 days, because a short negative can block searches that sell. That match is ours and only roughly Amazon's. Amazon has no pause for negatives, so taking one off deletes it; `Change back` adds it again. New ones are phrase match (up to 4 words) or exact match (up to 10), at most 80 characters. A product can be blocked the same way, by its ASIN.
- A keyword or product target that was added is never deleted. `Pause` in the change log pauses it. One that the ad group already has is refused.
- Amazon keeps a campaign's bidding strategy and placement adjustments together, so the app reads them again before each such change and sends all of them. A campaign that bids by Amazon's own rules can't be changed here. A placement adjustment that more than doubles the bids there needs the extra tick. Placement adjustments and Amazon's dynamic bidding can go above the highest bid, and their reviews say so.
- Besides the daily limit, a confirmer can set a highest bid, a highest budget for one campaign, and a largest increase at one time in percent (To-Do item 44). Each is optional and starts empty. They hold for everyone, both when a change is prepared and when it is confirmed, and also for new campaigns. Lowering is always allowed, also when the new value is still above a limit. The largest increase does not apply to new keywords and campaigns, which have no earlier value.
- `Stop all changes` blocks all sending from the app, for everyone, until a confirmer allows it again. It stops a list that is being sent, and the rest keeps waiting. Preparing still works. It does not pause any ads. The database keeps the switch, so it works even while Amazon does not answer. Every change of a limit or the switch is in the change log.
- `Change all back` in the change log prepares the old values of everything that was confirmed together, for one more review. It leaves out values that changed again since then, pauses added keywords, and reports what a limit refuses.
- In the waiting table, changes that can't be sent come first, then large ones, then the rest by campaign.
- For deciding on a bid, each keyword also shows Amazon's suggested bid with its range, whether it is delivering, the cost per click, ROAS with ACOS, and the click-through rate (operator, December 27, 2026). Clicking the suggested bid only fills in the amount; the change still goes through the review. Amazon allows few suggested bids at a time, so the page asks only for the keywords on screen, in small groups, and waits when Amazon is busy. Amazon refused most of these requests when they were first tried, so the app saves the ones it gets, shows them for up to 7 days, and the hourly job asks for missing ones and for new ones after a day. Without them the rest of the list still works.
- Top-of-search share is left out: Amazon's Reporting API v1 documents no field for it per keyword, and daily shares cannot be added up.
- The bid list starts with 10 rows, and `Show all` lists the rest.
- If bids cannot be read, pausing and budgets still work. Results per keyword come from a third report (`adGroupTarget.id`). If Amazon refuses or delays it, the other results are still saved and the page says why these are missing.
- The limit covers budgets, not Amazon's exact charge: Amazon averages a budget over the month, so one day can cost more. It also cannot stop changes made on Amazon itself.
- The app sends one change at a time and then reads the campaign back. It never repeats a send by itself. When Amazon's answer is unclear, the change shows as unknown until a later reading settles it. If the campaign changed on Amazon after the review, the change is refused.
- The change log keeps who, when, before, and after, and offers `Change back`, which goes through the same review. It is a table with one row per change (operator, December 28, 2026). A Claude's reason shows in full below its row; the operator likes to read the reasons, so never shorten them.
- A Claude project can read the ads and prepare changes without the app's pages (operator, December 28, 2026). For now the operator confirms each change in the app; letting it send changes within spending limits is not approved. It uses its To-Do key on `/api/amazon-ads`, after `can_prepare_ad_changes` is set on its row in `todo_people`; setting it back to false ends the access.
  - `GET` gives the results per campaign, search term, and keyword for 7, 14, and 30 days. Amounts are whole cents.
  - `POST` with `action: "controls"` gives the campaigns, ad groups, keywords, bids, suggested bids, daily limit, and change log as they are now. The answer is large.
  - `POST` with `action: "prepareChange"`, `campaignId`, `field`, `value`, and `reason` saves a change for review and answers with it. `field` is `state` or `target_state` (`ENABLED` or `PAUSED`), `budget`, `bid`, or `default_bid` (cents). `target_state`, `bid`, and `default_bid` also need the `itemId` of the keyword or ad group. A `bid` of `null` goes back to the default bid.
    - `group_state` and `product_state` (`ENABLED` or `PAUSED`) need the ad group's id, or the `id` from `products`, as `itemId`.
    - `new_target` adds a keyword (`keyword` and `matchType` `BROAD`, `PHRASE`, or `EXACT`) or a product (`asin` and `matchType` `PRODUCT` or `SIMILAR`) to `adGroupId`. `value` is the bid in cents, or `null` for the default bid.
    - `bid_strategy` has one of the strategies listed below as its `value`. `placement` has the percent (0 to 900) as its `value` and names the `placement`.
    - `name` has the new name as its `value`. `dates` has `{ "startDate": "2027-01-05", "endDate": "2027-01-31" }`; one that is left out stays, and an `endDate` of `null` means no end date. In the answers `before` and `after` are then one text, such as `2027-01-05/2027-01-31`, with nothing after the slash without an end. Each campaign in `controls` has its `startDate` and `endDate`.
  - `POST` with `action: "prepareChanges"` and `changes`, a list of up to 500 with the same fields, saves them together. Each line can have its own `reason`, or share the one beside the list. The answer names each line by its `index`, with the `id` it was saved under or the `problem` it was refused for. One bad line does not stop the others. `checkOnly: true` checks the list and saves nothing. Each line is compared with the limits by itself; the daily limit is checked again when each change is sent.
  - Negative keywords are in the `controls` answer as `negatives`: `id`, `campaignId`, `adGroupId` (null for the whole campaign), `keyword`, and `matchType`. To add one, send `field: "negative"`, `value: "ADDED"`, `keyword`, `matchType` (`PHRASE` or `EXACT`), and `adGroupId` unless it is for the whole campaign. To block a product, send `asin` in place of `keyword` and `matchType`. To take one off, send `field: "negative"`, `value: "REMOVED"`, and its `id` as `itemId`.
  - `POST` with `action: "prepareCampaign"`, `campaign`, and `reason` saves a new campaign for review. `campaign` has `name`, `budgetCents`, `bidStrategy` (`SALES_DOWN_ONLY`, the default, `SALES_UP_AND_DOWN`, or `MANUAL`), optional `placementAdjustments` (`placement` and `percent`, 0 to 900), and 1 to 5 `adGroups`. Each ad group has `name`, `defaultBidCents`, 1 to 20 `skus`, 1 to 200 `keywords` (`keyword`, `matchType` `BROAD`, `PHRASE`, or `EXACT`, and optional `bidCents`), and optional `negatives` (`keyword` and `matchType` `PHRASE` or `EXACT`). A new version with the same name replaces its own waiting one.
    - For automatic targeting, `campaign` also has `targeting: "AUTOMATIC"` (`MANUAL` is the default), and its ad groups have no `keywords`. `negatives` still work. Optional `automaticGroups` in an ad group is a list with `group` (`CLOSE_MATCH`, `LOOSE_MATCH`, `SUBSTITUTES`, or `COMPLEMENTS`), optional `bidCents` (null or left out for the default bid), and optional `state` (`ENABLED`, the default, or `PAUSED`). A group that is left out is on with the default bid, and at least one must be on.
    - In `controls`, the groups of an automatic campaign are in `bids.targets` with `isAutomatic: true`. Change them with `bid` and `target_state`, like a keyword.
  - `POST` with `action: "discardChange"` and `id` takes back a change it prepared itself.
  - Each campaign in `controls` has its `bidStrategy` and `placementAdjustments` (percent per placement).
  - `limits` in `controls` has the limits (null means none) and `isStopped`.
  - `POST` with `action: "keywordIdeas"` and `asins` (1 to 10), or a `campaignId` and an `adGroupId`, gives up to 100 of Amazon's keyword ideas, with suggested bids per match type in cents. Amazon takes products, not words, so a typed word can't be expanded.
  - `POST` with `action: "products"` gives the products each ad group advertises: `id`, `campaignId`, `adGroupId`, `asin`, `state`, and `delivery`.
  - `POST` with `action: "advertised"` gives one row per product and campaign, for campaigns that have not ended: `productId`, `campaignId`, `campaignName`, and `pausedBy` (`campaign`, `adGroup`, `product`, or null while it all runs).
  - `POST` with `action: "listings"` gives facts about the Amazon listings, so a Claude can check one before advertising it (operator, December 28, 2026, To-Do item 49). It is read only. `/api/listings` stays closed to a key, because it can also change listings.
    - Without `sku` it gives every listing from the hourly copy as `listings`, with `fetchedAt` (when the copy was made), `total` (how many Amazon has), and `error` (why the last refresh failed, or null). With `sku` it reads that one from Amazon at that moment and gives `listing` and `checkedAt`.
    - Each listing has `sku`, `asin`, `title`, `regularPriceCents`, `salePriceCents`, `saleStartsAt`, `saleEndsAt`, `saleState` (`scheduled`, `active`, `ended`, or null), `quantity`, `fulfilledByAmazon`, `buyable`, `discoverable` (shows in search), `isVariationParent`, and `issues` (`code`, `severity`, `message`, `attributes`). Only a single lookup has `description` and `bullets`, because the hourly copy does not hold them.
    - The app does not judge whether a listing is ready. It cannot see customization options set up in Seller Central, or whether Amazon Ads accepts the product. Amazon's FBA sales forecast is left out of `issues`.
  - `POST` with `action: "history"`, `kind`, `from`, and `to` gives saved results per day. `kind` is `campaigns`, `targets` (keywords and other targets), `searchTerms`, `placements`, or `products`. For `products`, `itemId` is the ASIN or the SKU, whichever Amazon gives for this account. `campaignId` and `adGroupId` are optional. `totals: true` adds the days up. One answer has up to 5,000 rows; when `nextOffset` is a number, ask again with it as `offset`. `saved` says which days are kept, when they were last read, and any problem.
  - `POST` with `action: "decisions"` and `since` (a time such as `2026-12-28T15:00:00Z`) gives its own changes that were confirmed or discarded since then, oldest first: `status` is `applied` (on Amazon), `failed`, `discarded`, or `accepted` or `unknown` (not clear yet), with Amazon's `message`, the reason, and `finishedAt`. `checkedAt` can be the next `since`. A change that was unclear comes back once it is settled.
  - When a person confirms or discards its change, the app starts its scheduled To-Do check (To-Do item 48, approved December 28, 2026). Everything decided within 2 minutes of the first decision shares one start. A change someone prepared in the app, and one it takes back itself, start nothing. The start carries no details. Failed changes are never sent again automatically.
  - `reason` is required, up to 500 characters, and shows with the change in the review and the log. A new change to the same thing replaces its own waiting one, never someone else's. It can have 500 changes waiting.
  - Its key can never confirm a change, set a limit, use the stop switch, ask for new results, or change the connection.
- `Sales by listing` shows total Amazon sales beside ad results for the chosen days (To-Do item 52, approved December 28, 2026), to help answer whether ads add sales or pay for sales that would come anyway. It only reads, and the app never says that ads are or are not working.
  - The first column is each listing's main image on Amazon, from the hourly copy of the listings (operator, December 28, 2026). Clicking it opens the same large view as in Listings. A listing without one shows an empty square.
  - Total sales come from the sales ledger, like the Dashboard, never from a second pull from Amazon. Canceled and refunded orders do not count. An order's item subtotal is shared over its items by price. Etsy is left out.
  - Ad cost and ad sales come from the saved daily history per advertised product. SKUs become products (ASINs) through the hourly copy of the Amazon listings; a SKU Amazon no longer lists has its own row.
  - Amazon credits an ad with everything bought within 7 days of the click, also other listings, and counts it on the day of the click. So sales without ads (total minus ad sales) are an estimate. When ad sales are above the total, it says `Can't tell`, never a negative number.
  - Days are Pacific days, like Amazon's ad days. ShipStation gives Pacific times without an offset and they are saved as they are, so the saved date already is the Pacific day (`amazonOrderDay`). If that is ever changed, change `amazonOrderDay` too.
  - Missing ad results are empty, never zero. Clicking a listing shows its last 52 weeks, from January 1, 2026 on. Weeks run from Monday to Sunday, like on `Ads dashboard`, and only full weeks show. For a Claude's key, weeks are counted back from the `to` it gives.
  - A listing Amazon ships itself says that sales may be missing, because the ledger only has orders that reach ShipStation. There were none on December 28, 2026.
  - A Claude's key can read the same with `POST` and `action: "salesByListing"`, `from`, and `to` (at most 400 days, from 2026-01-01). `by` is `total` (the default), `week`, or `day`; `listing` is the `key` of one listing and then gives every week or day, also those without sales. Each row has `key`, `asin`, `skus`, `title`, `orders`, `units`, `totalSalesCents`, `adSpendCents`, `adSalesCents`, `adOrders`, `withoutAdsCents`, and with `total` also `previousSalesCents` (the same number of days before). `null` means not known. `all` has the same sums for all listings together. One answer has up to 5,000 rows; when `nextOffset` is a number, ask again with it as `offset`.
- `Ads dashboard` shows whether the ads are changing over time (To-Do item 55, requested by Marketing, approved December 28, 2026). It only reads what the app already saved, and says nothing about what the numbers mean.
  - Four figures (ACOS, ad spend, ad sales, total Amazon sales) for the chosen days, compared with the period before or with `Before Claude's changes`.
  - The days are chosen with the same filter as on the main Dashboard (operator, December 28, 2026): `Today`, `Yesterday`, `7D`, `30D`, `This Month`, `YTD`, and `Custom`. Both pages use `src/date-range-filter.js`, and the server uses the Dashboard's rules for the days and for the period before. It opens on `30D`, because ad results for today are never in yet.
  - Amazon sends ad results a day or more late, and they are saved from a first day on. The ad figures cover the part of the chosen days that is saved, the page says which part, and the period before is shortened to as many days. Days without any saved results show `Not in yet` or `Not saved`. Total sales cover all chosen days. Today alone is not compared, because it is not over.
  - Numbers of other days never stand under the chosen ones: while new days load the old numbers are dimmed, and if they can't be read only the problem and `Try again` show.
  - `Before Claude's changes` is always November 28 to December 27, 2026. Its days are fixed, not its numbers, because Amazon was still adding sales to its last week when it was chosen. The page says how many days are in both periods. Periods of different lengths are compared per day.
  - The ACOS chart has one point per week, each covering 28 days, because the account gets about one ad order a day. The scale is 0% to 100%, with `Over 100%` and `No sales` above it. A campaign's line starts once it has 28 days of results and keeps its color. At most eight campaigns are drawn, those with the most spend; the table has them all.
  - Percentages are always totals divided by totals. No ad sales is `No sales`, never 0%, and results that are not saved are missing, never zero.
  - Weeks run from Monday to Sunday in Pacific days, and only full weeks are drawn: those of the chosen days, and at least 12. The last 7 days are marked as still being counted.
  - Markers count the ad changes made in this app (`applied` in the change log, without settings), by Pacific day. Changes made on Amazon's own site are not marked.
  - The target is a line on the chart and limits nothing. Only someone who can confirm ad changes can set it. It is saved in `amazon_ads_connections.target_acos_percent`, starts empty, and changes to it are in the change log.
  - `POST` with `action: "dashboard"` or `"setTargetAcos"` is for people only, not for a Claude's key.
- `Search positions` shows where our listings are in Amazon's search, checked once a week (To-Do item 53, approved December 28, 2026).
  - DataForSEO does the searches; this app never searches Amazon itself. DataForSEO gets only the search words, the country, and the language. It needs the server-only variables `DATAFORSEO_LOGIN` and `DATAFORSEO_PASSWORD`. Without them the page says so and nothing runs.
  - One search costs $0.0015 and gives about 100 normal results plus the ads among them. It is paid from the balance at DataForSEO, and a check starts only when the balance covers it.
  - The list starts empty and holds only what Marketing or a person adds (operator, December 28, 2026: "Marketing should provide them"). The keywords of our own campaigns are not added by themselves. A keyword may be one we don't advertise on.
  - The list is capped, at 800 to start with, so the cost can't creep up. Only someone who can confirm ad changes sets the cap. When the list is full, more keywords are refused with the reason. After the cap is lowered below the list, the keywords added last are left out and named on the page.
  - The very first check runs by itself once the list has keywords, with at most the first 50 in the order they were added. After it, nothing is checked until someone who can confirm ad changes presses `Start weekly checks`. Weekly checks start on Mondays at 12:00 UTC, at least three days after the one before.
  - `/api/cron/check-search-positions` runs every 10 minutes and does the next step: start a check that is due, send searches, or read answers. A search is saved as being sent before it is paid for. If it is not known whether one was sent, it is marked as failed and never sent again.
  - A position is the best place of a listing, with normal results and ads counted apart from 1. `Not in the first 97` names how many normal results there were. A search that failed shows as failed, never as not found. Only our own listings are saved, never other sellers' products.
  - Every check is kept. Clicking a keyword shows its earlier checks, and the page can show an earlier check in full.
  - People can remove every keyword, a Claude only the ones it added itself. Saved positions stay.
  - A Claude's key can use these with `POST`:
    - `action: "searchPositions"`, with `runId` for an earlier check, gives `runs`, `cap`, `trackedCount`, `leftOut`, `nextCheckAt`, `problem`, and `rows`. Each row has `keyword`, `status` (`checked`, `failed`, `waiting`, or `new`), `checkedAt`, `normalCount`, `adCount`, `isTracked`, `addedBy`, and `listings` with `asin`, `sku`, `title`, `normal`, `ad`, `previousNormal`, and `previousAd`. `normalOverall` and `adOverall` count both kinds together.
    - `action: "searchPositionHistory"` with `keyword`, `listing` (SKU or ASIN), or both, and optional `from`, `to`, and `offset`, gives `count` and up to 1,000 `rows`, newest first.
    - `action: "addSearchKeywords"` or `"removeSearchKeywords"` with up to 500 `keywords` gives a `result` for each: `added`, `alreadyTracked`, or `refused` with a `problem`; `removed`, `notTracked`, or `addedBySomeoneElse`.
  - `action: "setSearchSettings"` (`cap` with `current`, or `weeklyOn`) is for people who can confirm ad changes, never for a key.
- Ads use the Amazon Ads API, not the Selling Partner API. It needs its own approval from Amazon, its own Login with Amazon app, and the server-only variables `AMAZON_ADS_CLIENT_ID` and `AMAZON_ADS_CLIENT_SECRET`. `AMAZON_ADS_REDIRECT_URI` is optional and defaults to `/api/amazon-ads-callback` on the address in use. Until both variables are set, the page lists the setup steps.
- Amazon has one permission for the Ads API and it includes managing ads, so this app enforces what may change: it creates reports, and after a confirmation it creates a campaign, or updates its state, budget, name, dates, bidding, ad groups, products, keywords, bids, or negatives. It deletes only negatives.
- The sign-in is encrypted before storage with the same server key as the Etsy connection and never reaches the browser. If the sign-in can open several US ads accounts, the operator picks one.
- Results use Amazon's Reporting API v1 (version 3 retires June 30, 2027). Amazon prepares reports in the background, so Refresh asks for them and the page checks once a minute. An hourly job collects finished reports and asks for new ones once a day.
- Daily results are also kept permanently (To-Do item 44, approved December 28, 2026), in `amazon_ads_daily`: per campaign, keyword, search term, placement, and advertised product. The hourly job moves each kind one report on. It reads the last 30 days again once a day, because Amazon corrects them, and then fills in older days, 30 at a time, until three reports in a row bring nothing. A kind Amazon refuses does not stop the others, and an empty or failed report never clears saved days. The page itself does not use this history yet.
- Assumption to confirm on the live account: the report field names for placements and advertised products, and how far back Amazon gives daily results.
- When some changes on the list fail, the message names each one with its own reason and says whether it still waits (operator, December 28, 2026). A tab that stays open keeps the code it was opened with, so the page compares the server's version and asks for a reload after an update.
- The round-arrow button beside the heading, the same one as on Orders, reads the page again (operator, December 28, 2026): the saved results, the campaigns and bids as Amazon has them now, and the waiting changes. It keeps the period, search, and picked campaigns. The green `Refresh` is different: it asks Amazon for new results, which takes a few minutes.
- Results end yesterday, by Pacific time. A failed, late, or unreadable report keeps the last good results and shows why. A missing column stops the update; it must never appear as zeros.
- Assumption to confirm with the first real change: reading and updating campaigns follows Amazon's published examples and has not been tried on a live ads account. If campaigns cannot be read, the results stay and the change buttons are hidden.
- Etsy Ads cannot be added the same way. Etsy's API (checked December 23, 2026) has nothing for ads.

## Privacy Policy Page

- `/privacy` is a public page that opens without signing in (operator, December 23, 2026). Amazon's Login with Amazon security profile links to it. It is the static file `privacy.html`, with no scripts, cookies, or tracking.
- Its wording must match what the app does. Update it, and its date, when the app starts to store new customer data, sends data to a new service, or changes what it sends to an AI service.
