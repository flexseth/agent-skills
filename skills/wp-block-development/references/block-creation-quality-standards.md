**Final Block Creation UX Checklist** Quality standards for block creation

#### Architecture

Given requirements, does the implementation fit:

- Is the block type correct (static vs. dynamic vs. interactivity-based)?
- Is `block.json` the single source of truth, or is configuration scattered?
- Are attributes typed correctly, with sensible defaults?
- Are `block.json` `supports`, `attributes`, and `apiVersion` aligned with current Block API?

#### Component Choice and Aesthetics

Lean into judgement when considering the specification, as it was provided by the user:

- take spacing, color and typography from block `supports` and theme presets, with no hard-coded values
- build for the requirements: with little or no scope - prefer simplicity - iterability and code readability

Review and compare options for complexity, future proofing, and beauty:

- choose the component at the right level of abstraction (e.g. `<ComboboxControl>` over hand-rolled dropdown, `RangeControl` over numeric input where appropriate)
- choose controls for picking items with the rules in "Picking items from a list" below
- never use components marked for deprecation; find their successor
- build for mobile: include touch interactions, gestures, easy navigation and overall usability

##### Picking items from a list

When the user picks from a list of items (options, posts, users, terms, media or the plugin's own records), use the first rule that matches:

1. The options are fixed in code: `SelectControl`, or `RadioControl` for a few options the user should see at once.
2. The user picks one record by name: `ComboboxControl`, searching the REST API as they type with `onFilterValueChange`. Core's Post Author and Avatar blocks do this.
3. The user picks several records by name: `FormTokenField`. Core's Query Loop author and parent controls do this.
4. The user needs to filter by more than one field, sort, page through results, or see previews such as thumbnails: `DataViewsPicker` in a `Modal`, opened from a button in the block sidebar or toolbar. Core's media library modal does this.
5. A plugin admin screen lists records to browse, filter and act on: `DataViews`.

Never put `DataViews` or `DataViewsPicker` directly in the block sidebar, and never use them for frontend output (`save()` or a view script). `@wordpress/dataviews` is bundled into the build rather than loaded from WordPress, so use it only for rules 4 and 5.

#### Experimental APIs

- Use stable APIs by default. A detailed spec is not approval to use an experimental one.
- Use an `__experimental` key in `supports` only when no stable key works, and tell the user.
- Ask the user before importing an `__experimental` or `__unstable` API. Name the API, why it is needed and the fallback.
- In `save()`, let `useBlockProps.save()` apply styles to the wrapper where possible.
- If styles must go on an inner element, use Core's `__experimentalGet*ClassesAndStyles` helpers when there is no stable version, and tell the user. Do not write a custom replacement.
- Do not use any other experimental API in `save()` without the user's approval.
- If the output of `save()` changes, add a `deprecated` version.
- Do not use private or Gutenberg plugin-only APIs in distributed blocks.
- Before asking for approval, weigh the API's age, commit history, open issues and roadmap.

#### Extending Beyond WordPress Core

Unless explicitly specified, use WordPress's bundled JavaScript libraries or React + Gutenberg 

- see: `third-party-dependencies.md`

#### Accessibility

WCAG + WordPress Accessibility Handbook

- Is every interactive element keyboard-accessible?
- Are ARIA roles and labels present and meaningful?
- Is focus management explicit (especially for modals, popovers, tabs)?
- Will color contrast meet 4.5:1 for body text and 3:1 for large text?
- Are screen-reader announcements intentional, not noisy?

#### UX
- Is every control a core component, unless the reason for a custom one is documented?
- Are common settings visible first, with the rest grouped in labeled panels (e.g. `PanelBody`)?
- Does the saved/rendered output match the editor preview?
- Can every control be reached with Tab, in visual order, with a visible focus style?
- Does every user-facing string use a translation function with the block's text domain?
- Does a new block with no content show a useful placeholder?
- If the block fetches data, does it handle loading, empty and error states in the editor and on the frontend?

#### Performance
- Are packages that are bundled into the build, such as `@wordpress/icons` and `@wordpress/dataviews`, imported only where needed?
- Are re-renders bounded (memoization where it matters, no churn in `useEffect`)?
- For dynamic blocks: is server-side rendering necessary, or could a static block do the job?
- Is caching addressed in `README.md` if relevant (WP Super Cache, transients for expensive renders)?

#### Security
- Does every REST route or AJAX handler sanitize its input (e.g. `sanitize_text_field()`, `absint()`, a REST `sanitize_callback`)? Request parameters are never safe. Are values that choose a field, post type, meta key or sort order, including block attributes used in `render.php`, checked against an allowlist (`in_array( $value, $allowed, true )` or a REST `enum`)?
- Is every PHP output escaped where it is printed, for its context, with `esc_html()`, `esc_attr()`, `esc_url()` or `wp_kses_post()`, in `render.php`, a `render_callback` and any admin screen? Exception: print a container block's `$content` (its rendered inner blocks) unescaped, as Core does; escaping it breaks nested blocks.
- Does JavaScript keep attribute and API data out of HTML sinks (no `innerHTML`, `dangerouslySetInnerHTML` or `RawHTML`; use JSX or `textContent`), and is data passed from PHP to scripts with `wp_json_encode()` or `wp_interactivity_state()`, not string concatenation?
- Are nonces in place for AJAX and admin actions?
- Are capabilities checked before privileged operations? Sanitizing input and checking a nonce don't authorize the request. Does every REST route have a `permission_callback` that checks a capability (no `__return_true` on routes that change data), and does every AJAX handler call `current_user_can()`?