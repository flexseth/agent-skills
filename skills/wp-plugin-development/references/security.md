# Security Guardrails for Plugin Development

Consult this **security reference** when 
- creating new plugins or features
- updating existing plugins or features
- assessing or hardening plugin security

## Table of Contents

**Displaying data and handling input**
- sanitizing, validating, and allowlisting input
- escaping output late
- rendering shortcode, dynamic block, and filter callback output

**Database operations**
- preparing data for CRUD
- safely handling dynamic SQL queries
- working with user-controlled tables
- prohibit use of PHP database extensions such as `mysqli` or `PDO`
- considering raw SQL imports

**REST/AJAX requests**
- checking authorization and CSRF protection together
- registering REST routes and abilities with a `permission_callback`
- handling `wp_ajax_nopriv_*` requests
- failing closed when a security check fails

**Files**
- handling uploads
- writing files, and checking paths before reading or deleting
- deserializing untrusted data
- including, downloading, or evaluating code, and running shell commands

**External services**
- documenting external services and asking for consent
- making outbound requests and redirecting visitors
- building AI features, logging users in, and creating or updating users

**Plugin lifecycle state**
- keeping state without PHP sessions, and scoping PHP configuration changes
- changing plugin or theme state, auto-update settings, or update sources
- handling activation, deactivation, and uninstall (see `lifecycle.md` in this folder)

## How to Apply These Rules

Rules are listed in the order in which you would apply them while building a plugin, and each section labels its rules as follows:

- **Prohibited**: do not implement, whatever the justification.
- **Required**: safeguards every implementation must have.
- **Exceptions**: narrow cases that are allowed only with an explicit functional justification, documented in code (and in the readme when users are affected).

## Checklist

Work through the sections that apply to the change:

- [ ] Every privileged action, sensitive read, or persistent write checks authorization *and* CSRF protection.
- [ ] Every REST route and ability has a `permission_callback` that resolves and enforces the right capability.
- [ ] Security checks fail closed: their return values are checked, and the request stops when they fail.
- [ ] Input is read by explicit key, unslashed, validated, and sanitized for its type.
- [ ] Request values that select names, paths, callbacks, capabilities, or targets go through a fixed allowlist or map.
- [ ] Output is escaped late, including shortcode, dynamic block, and filter callback output.
- [ ] SQL uses `$wpdb->prepare()` for values and allowlisted identifiers.
- [ ] No code execution or executable uploads; by default, no writes outside the plugin's uploads subdirectory (narrow exceptions in `files/02-file-writes.md`).
- [ ] No `unserialize()` / `maybe_unserialize()` of untrusted data; magic methods have no dangerous side effects.
- [ ] Each weakness was assessed for what it unlocks when chained with others, not in isolation.
- [ ] External services are documented in the readme; credentials come from platform APIs.
- [ ] No global sessions, global PHP config changes, or silent plugin/theme/update changes.

## Request Authorization and REST Endpoints

Nonces help prevent CSRF; they are not authorization. Capability checks are authorization; they do not stop CSRF. Privileged actions, sensitive-data disclosure, and persistent writes need both.

**Required**

- Pair nonces (`check_admin_referer()`, `check_ajax_referer()`, `wp_verify_nonce()`) with `current_user_can()`.
- Check object-level capabilities when the request names a target: `current_user_can( 'edit_post', $post_id )`, `current_user_can( 'edit_user', $user_id )`, not only a generic capability.
- Give every `register_rest_route()` and `wp_register_ability()` call a `permission_callback` that checks the capability the operation needs. For REST requests authenticated by cookie, core verifies the `wp_rest` nonce (`X-WP-Nonce`); the `permission_callback` supplies the authorization.
- Make sure a referenced callback resolves (function exists, method is public and on the right class) and returns `true` only when the permission holds. A callback that always returns `true`, or only checks `is_user_logged_in()` for a privileged operation, is not a permission check.
- For `wp_ajax_nopriv_*` handlers, assume unauthenticated attacker-controlled traffic. Return JSON with `wp_send_json_success()` / `wp_send_json_error()` and never expose private data.
- Don't use `is_admin()` as an authorization check. It reports whether the request targets an admin screen, and it is `true` for `admin-ajax.php` and `admin-post.php` requests, including unauthenticated ones.
- Fail closed. `wp_verify_nonce()` and `check_ajax_referer( $action, $arg, false )` return `false` instead of stopping the request; check the result and stop on failure. Treat a `WP_Error` from any check as a denial.
- Start every PHP file that can be requested directly with `defined( 'ABSPATH' ) || exit;` so its code never runs outside WordPress.

**Exceptions**

- `'permission_callback' => '__return_true'` only for routes that are intentionally public (read-only, no private data, no side effects beyond what an anonymous visitor may trigger). Add a comment saying the route is public and why.
- Verification inside the handler instead of the callback, when the callback cannot do it (for example, a webhook that verifies an HMAC signature over the raw body). Prefer doing it in `permission_callback`; if it must live in the handler, comment why and reject before any side effect.

```php
// Unsafe: anyone can change settings.
register_rest_route( 'myplugin/v1', '/settings', array(
	'methods'             => 'POST',
	'callback'            => 'myplugin_rest_save_settings',
	'permission_callback' => '__return_true',
) );

// Safe: authorization is enforced before the handler runs.
register_rest_route( 'myplugin/v1', '/settings', array(
	'methods'             => WP_REST_Server::EDITABLE,
	'callback'            => 'myplugin_rest_save_settings',
	'permission_callback' => static function () {
		return current_user_can( 'manage_options' );
	},
) );
```

For REST schemas and argument validation, see the `wp-rest-api` skill; for abilities, see the `wp-abilities-api` skill.

Upstream reference:

- https://developer.wordpress.org/apis/security/nonces/
- https://developer.wordpress.org/rest-api/extending-the-rest-api/adding-custom-endpoints/#permissions-callback

## Inputs: Sanitization is Not Authorization or Allowlisting

### Input references

- **IN-1 — Nonces:** For applicable cookie-authenticated browser state changes, use a nonce for CSRF protection alongside authentication and capability checks. A nonce is not authentication; webhooks, CLI, and cron need transport-appropriate checks, not a universal WordPress nonce. See [`01-nonce-input.md`](security/input/01-nonce-input.md).
- **IN-2 — Explicit keys:** Read only expected request keys and unslash each value before processing; do not process a whole request array. See [`02-explicit-keys.md`](security/input/02-explicit-keys.md).
- **IN-3 — Type-specific handling:** Validate and sanitize according to the expected data type. Secrets (IN-5) and fixed choices (IN-6) are the exceptions: check that the value is a string, then validate it without sanitizing. URL storage sanitation does not establish an allowed host or prevent SSRF. See [`03-validate-sanitize-type.md`](security/input/03-validate-sanitize-type.md).
- **IN-4 — IDs:** Convert numeric IDs with `absint()` and reject `0`. `absint()` coerces malformed input (`'5abc'` becomes `5`) rather than validating it, and a conversion does not authorize access to the object, so check the capability on the converted ID. See [`04-cast-ids.md`](security/input/04-cast-ids.md).
- **IN-5 — Secrets:** Do not transform, display, or log opaque secrets; validate without changing them and use them only for their intended purpose. See [`05-secrets.md`](security/input/05-secrets.md).
- **IN-6 — Sensitive positions:** Sanitization does not authorize or allowlist request-selected names, callbacks, or targets; use a fixed map or allowlist and transport-appropriate authorization and CSRF controls. See [`06-allowlist-sensitive-positions.md`](security/input/06-allowlist-sensitive-positions.md).

## Escaping Output

**Required**

Escape late, at output, using the function that matches the context:

- HTML text: `esc_html()`
- HTML attribute: `esc_attr()`
- URL: `esc_url()`
- Textarea: `esc_textarea()`
- JavaScript strings inside `<script>`: `wp_json_encode( $value, JSON_HEX_TAG | JSON_HEX_AMP )`, with no quotes around it, because it adds its own
- JavaScript strings inside an inline event handler attribute such as `onclick`: `esc_js()`, inside single quotes

### Internationalization (i18n) and Localization (l10n)

**Required** 

When printing fixed, user-facing text that you write in plugin code, translate and escape it in a single call. Never output the unescaped result of a translation function such as `__()` or `_e()`. Choose the function by output context:

- `esc_html__()` / `esc_html_e()` / `esc_html_x()` for HTML text
- `esc_attr__()` / `esc_attr_e()` / `esc_attr_x()` for attributes

```php
// Unsafe: nothing escapes the translation.
echo __( 'Settings saved.', 'myplugin' );
_e( 'Settings saved.', 'myplugin' );

// Safe: translate and escape in one call.
echo esc_html__( 'Settings saved.', 'myplugin' );
esc_html_e( 'Settings saved.', 'myplugin' );
```

WordPress has no combined translate-and-escape functions for other contexts. Wrap the translation function in the matching escaping function:

- URLs: `esc_url( __( 'https://example.com/help', 'myplugin' ) )`
- Textareas: `esc_textarea( __( 'Default text', 'myplugin' ) )`
- JavaScript strings: pass translated strings through `wp_localize_script()` or `wp_json_encode()` with the flags above, or use `wp_set_script_translations()` with `@wordpress/i18n`, instead of `esc_js()`.

Escape dynamic values separately, and put them in `printf()` placeholders instead of concatenating them into the translatable string.
```php
// Unsafe: the dynamic value is concatenated into the translatable string, so no translation matches, and it is printed unescaped.
echo __( 'Hello, ' . $name, 'myplugin' );

// Safe: a placeholder in the translatable string, and the dynamic value escaped separately.
printf( esc_html__( 'Hello, %s', 'myplugin' ), esc_html( $name ) );
```

For JSON data, prefer `wp_json_encode()` and pass data through WordPress script APIs such as `wp_add_inline_script()` or `wp_localize_script()`.

For user-provided HTML, restrict allowed markup with `wp_kses_post()` or `wp_kses()` before output.

### Escaping Callback Output
Escape the output of callbacks that render into content:
- Shortcodes
- Dynamic blocks - `render_callback` / `render.php`
- Filters on `the_content`, `the_title`, or `render_block`
- Contributors can insert shortcodes and blocks, so their attributes are untrusted.

```php
// Unsafe: attributes printed raw, and the shortcode echoes instead of returning.
add_shortcode( 'myplugin_badge', static function ( $atts ) {
	echo '<span class="' . $atts['class'] . '">' . $atts['label'] . '</span>';
} );

// Safe: normalized attributes, escaped per context, markup returned.
add_shortcode( 'myplugin_badge', static function ( $atts ) {
	$atts = shortcode_atts( array( 'class' => '', 'label' => '' ), $atts, 'myplugin_badge' );
	return sprintf(
		'<span class="%s">%s</span>',
		esc_attr( $atts['class'] ),
		esc_html( $atts['label'] )
	);
} );
```

## Database Operations

Each directive is summarized here. The full rules (Prohibited, Required, Exceptions), code samples, and attack methodology are in its own file, which `SKILL.md` lists.

- **DB-1, use `$wpdb`:** use `$wpdb` and the WordPress database APIs, never `mysqli_*` or `PDO` (`database/01-use-wpdb.md`).
- **DB-2, prepare values:** use `$wpdb->prepare()` for every dynamic value, or `$wpdb->insert()` / `update()` / `delete()` with a formats array. Sanitizing is not a substitute (`database/02-prepare-values.md`).
- **DB-3, dynamic lists:** one placeholder per list item, and handle an empty list before querying (`database/03-dynamic-lists.md`).
- **DB-4, identifiers:** table names, column names, and `ORDER BY` keys from the request must come from an allowlist and go through `%i` (`database/04-identifiers.md`).
- **DB-5, combined query:** apply DB-2, DB-3, and DB-4 together in one `$wpdb->prepare()` call when a query has both a dynamic list and a request-chosen sort (`database/05-combined-query.md`).
- **DB-6, raw SQL imports:** the only exception to the SQL rules. Only a plugin-produced file verified against a keyed hash, or an administrator-supplied file, behind a nonce and capability check (`database/06-sql-imports.md`).

## Code Execution, Uploads, and Files

Each directive is summarized here. The full rules (Prohibited, Required, Exceptions), code samples, and attack methodology are in its own file, which `SKILL.md` lists.

- **FILE-1, uploads:** check a nonce and, unless the form is public, a capability, prefer `wp_handle_upload()` or `media_handle_upload()` with a `mimes` allowlist when types are limited, and never allow executable or active types, including unsanitized SVG (`files/01-uploads.md`).
- **FILE-2, file writes:** never store persistent data in the plugin directory or write executable code to disk (drop-ins excepted). By default, write only under a plugin directory in `wp_upload_dir()['basedir']`, and always use a path the request cannot change, default permissions, and a location no URL reaches for private data (`files/02-file-writes.md`).
- **FILE-3, paths and deletes:** before a destructive operation on any path that is not written in the code, and before reading or serving a request-chosen file, check a nonce and a capability (browser requests), reject stream wrappers, confirm with `realpath()` that the path is inside the base folder, and confirm that the feature created the file (`files/03-paths-and-deletes.md`).
- **FILE-4, deserialization:** by default, use JSON instead of `unserialize()` or `maybe_unserialize()`, never call them on data an attacker can influence, even with `allowed_classes => false`, and keep magic methods free of side effects (`files/04-deserialization.md`).
- **FILE-5, includes and remote code:** pick included files from a fixed map of allowed keys, never build an `include` or `require` path from a request, stored, or remote value, and ship all code in the plugin instead of downloading it. Installs through core's installer and updates follow Operational and Lifecycle Safeguards below (`files/05-includes-remote-code.md`).
- **FILE-6, no code evaluation:** never add a feature that runs or prints arbitrary user-supplied PHP, JavaScript, or CSS, even for administrators, and never use `eval()`, `create_function()`, or `assert()` on string code; offer structured settings or hooks instead (`files/06-no-code-evaluation.md`).
- **FILE-7, shell commands:** use a PHP or WordPress API; only when none does the job, run a fixed command with every argument other than the file from an allowlist, a file path the plugin resolved, and every argument in `escapeshellarg()` (`files/07-shell-commands.md`).

## External Services, Credentials, and Privileged State

Each directive is summarized here. The full rules (Prohibited, Required, Exceptions), code samples, and attack methodology are in its own file, which `SKILL.md` lists.

- **SVC-1, disclose services:** document every fixed third-party service in the readme (purpose, data, timing, and terms or privacy link), send only the data the purpose needs, and by default contact no third-party server before the user explicitly agrees (`services/01-disclose-services.md`).
- **SVC-2, outbound requests:** never disable TLS verification, and when a URL comes from input or settings, use `wp_safe_remote_get()`, `wp_safe_remote_post()`, `wp_safe_remote_head()`, or `wp_safe_remote_request()`, check its host against a fixed allowlist unless the feature must accept any URL, and never return the raw response (`services/02-outbound-requests.md`).
- **SVC-3, redirects:** redirect with `wp_safe_redirect()` followed by `exit`, set the fallback with `wp_validate_redirect()`, never pass a request-supplied URL to `wp_redirect()`, and allow another host only as a narrow exception, never from input or a setting non-administrators can change (`services/03-redirects.md`).
- **SVC-4, AI features:** build AI features on the WordPress AI Client (`wp_ai_client_prompt()`), never read or look up its provider keys yourself, check the result with `is_wp_error()`, and say in the readme what content is sent and when (`services/04-ai-client-credentials.md`).
- **SVC-5, logins and auth cookies:** never log users in, create session tokens, or read or forward auth cookies unless that is the feature's stated purpose and the user has been told; login tokens must be random, stored hashed, short-lived, and single-use (`services/05-auth-cookies-sessions.md`).
- **SVC-6, user creation and updates:** before creating or changing a user, verify the nonce on cookie-authenticated requests and, by default, the matching capability (such as `create_users`, `edit_user`, or `promote_user`), and never let a request choose an arbitrary role, user ID, or field (`services/06-user-creation-updates.md`).

## Operational and Lifecycle Safeguards

Each directive is summarized here. The full rules (Prohibited, Required, Exceptions), code samples, and attack methodology are in its own file, which `SKILL.md` lists.

- **OPS-1, PHP sessions:** never call `session_start()` at file load or on hooks ordinary requests reach, keep a flow's state in user meta or an expiring transient, and limit any unavoidable session to isolated, non-cacheable requests that close it promptly (`lifecycle/01-php-sessions.md`).
- **OPS-2, PHP configuration:** change a PHP setting (time, memory, error, debug) only inside the operation that needs it, after any nonce and capability checks, restore it where possible, and never show errors to visitors, lower error reporting, or turn logging off (`lifecycle/02-php-configuration.md`).
- **OPS-3, plugin and theme state:** never silently install, activate, deactivate, or re-activate plugins or themes; by default, change their state only on an informed administrator's explicit action, with a nonce and the matching capability check, and install only from WordPress.org (`lifecycle/03-plugin-theme-state.md`).
- **OPS-4, updates:** in a plugin hosted on WordPress.org, never update or install code from another server; in any plugin, never force auto-updates on or off or change others' update data, and by default leave update settings and sources alone (`lifecycle/04-updates.md`).
- For validating paths and scope before a destructive filesystem operation, see FILE-3 (`files/03-paths-and-deletes.md`).

## Chained Vulnerabilities

Assess each weakness by what it unlocks in combination, not in isolation. A "low-severity" gap is often one link in a full site takeover:

- **Missing capability check → stored XSS → admin takeover.** A subscriber can save a value the plugin later prints unescaped in wp-admin. The script runs in an administrator's session, can read any nonce on the page, and can create an administrator, edit plugin files, or install a plugin. Nonces and capability checks don't stop it, because the request comes from a real administrator. Fix both links: authorize the write *and* escape the output.
- **Arbitrary option update → privilege escalation.** An unrestricted `update_option()` lets an attacker set `users_can_register` and `default_role` to `administrator`, then register. Fix: authorize, and allowlist the option name.
- **Object injection → gadget chain → file write → code execution.** Untrusted `unserialize()` plus any loaded class whose `__destruct()` or `__wakeup()` writes or deletes files is enough. Fix: no untrusted deserialization, and no side effects in magic methods.
- **Path traversal or unrestricted upload → executable file in the web root.** Fix: plugin-owned directory, fixed names, path validation, no executable types.

When fixing a finding, check what else reaches the same data, sink, or file, and close every link, not just the one reported.

## Final Pass Review
- [ ] **Checklist** Ensure all security checklist items are addressed and properly implemented.
- [ ] **Edge Cases** Handle each edge case you found, or report it to the user. Don't skip one silently.
- [ ] **PCP** Run the code through the Plugin Check Plugin's CLI tool to catch any remaining issues. Any findings should be addressed before finalizing the review, and security sniff ignores should be documented and justified.

Common review guidance:

- https://developer.wordpress.org/plugins/wordpress-org/detailed-plugin-guidelines/
- https://developer.wordpress.org/plugins/wordpress-org/common-issues/
