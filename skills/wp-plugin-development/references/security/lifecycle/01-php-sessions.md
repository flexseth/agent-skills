# Lifecycle: No Global PHP Sessions

**Prohibited**

- Calling `session_start()` globally: at file load, or on a hook that ordinary requests reach, such as `plugins_loaded` or `init`. PHP sessions break page caching and REST loopback requests.

**Required**

- Keep a flow's state in WordPress storage: user meta for a logged-in user, or a transient for a visitor, keyed to a random token and given an expiration. Delete it when the flow ends. If a token arrives but its state is gone, tell the visitor to start again; do not treat it as a first step.
- Carry the token in a cookie set when the flow starts (`HttpOnly`, `SameSite=Lax`, and `Secure` on HTTPS), or in a hidden field, never in a URL: a shared link would give the answers away.
- Keep every response that shows a step of the flow out of caches, the first step included, because the same URL shows stored answers later. `admin-ajax.php` and `admin-post.php` send no-cache headers themselves; anywhere else, call `nocache_headers()` before any output.
- If a flow really needs a session, start it only within the isolated, non-cacheable requests that use it, only when none is active, and with `cookie_httponly`, `cookie_samesite`, and, on HTTPS, `cookie_secure` set. In each request where your code opened it, close it with `session_write_close()` on every path, as soon as the last use of `$_SESSION` is done and before any HTTP request. Never close a session that other code opened.

**Exceptions**

- An isolated, non-cacheable flow that cannot work without a PHP session, for example because a CAPTCHA library keeps its challenge in `$_SESSION`. State the reason in a code comment, and in the readme when users are affected. The session rules above still apply, along with the nonce and capability checks the action needs.

## Code

Shows: a multi-step public form that keeps its state in a transient instead of a session.

```php
// Unsafe: every page view opens a session, sends no-cache headers, and holds the session's lock until the request ends.
add_action( 'init', 'myplugin_start_session' );
function myplugin_start_session() {
	if ( ! session_id() ) {
		session_start();
	}
}

// Safe: no session. The state is a transient keyed to a random token that only this visitor's form holds.
add_action( 'wp_ajax_nopriv_myplugin_save_step', 'myplugin_save_step' );
add_action( 'wp_ajax_myplugin_save_step', 'myplugin_save_step' );
function myplugin_save_step() {
	check_ajax_referer( 'myplugin_save_step' ); // Public form, so there is no capability to check.
	// phpcs:ignore WordPress.Security.ValidatedSanitizedInput.InputNotSanitized -- Only its hash is looked up, under a fixed prefix, so only a token issued here matches. A sanitizer could change it.
	$token = wp_unslash( $_POST['token'] ?? '' );
	$state = is_string( $token ) ? get_transient( 'myplugin_flow_' . hash( 'sha256', $token ) ) : false;
	if ( '' === $token ) {
		$token = wp_generate_password( 32, false ); // First step: the form has no token yet.
		$state = array();
	} elseif ( ! is_array( $state ) ) {
		wp_send_json_error( array( 'restart' => true ), 410 ); // The earlier answers have expired: the form says so, drops its token, and returns to step one.
	}
	// Any visitor can store an entry. The length cap and the expiration limit a flood of them, but do not prevent one.
	$state['topic'] = mb_substr( sanitize_text_field( wp_unslash( $_POST['topic'] ?? '' ) ), 0, 100 );
	set_transient( 'myplugin_flow_' . hash( 'sha256', $token ), $state, HOUR_IN_SECONDS ); // The final step deletes it with delete_transient().
	wp_send_json_success( array( 'token' => $token ) );
}
```

Shows: the exception, inside a contact form's `admin-post.php` handler. `myplugin_captcha_is_valid()` and `myplugin_send_message()` are hypothetical.

```php
// Unsafe: the session cookie gets no protection, and the session stays open, and locked, while the message is sent.
session_start();
if ( myplugin_captcha_is_valid( $_POST['answer'] ) ) {
	myplugin_send_message();
}

// Safe: the library works only with $_SESSION. Only the request that shows the form, which no cache may store, and this one open a session, both in this way.
check_admin_referer( 'myplugin_contact' ); // Public form, so there is no capability to check.
$answer  = sanitize_text_field( wp_unslash( $_POST['answer'] ?? '' ) );
$options = array(
	'cookie_httponly' => true,
	'cookie_samesite' => 'Lax',
	'cookie_secure'   => is_ssl(),
);
$opened  = PHP_SESSION_ACTIVE !== session_status(); // False when other code has a session open: share it, and leave it open.
if ( $opened && ! session_start( $options ) ) {
	wp_die( esc_html__( 'Please try again later.', 'myplugin' ), '', array( 'response' => 503 ) );
}
try {
	$valid = myplugin_captcha_is_valid( $answer );
} finally {
	if ( $opened ) {
		session_write_close(); // Also runs when the library throws.
	}
}
if ( ! $valid ) {
	wp_die( esc_html__( 'Invalid request.', 'myplugin' ), '', array( 'response' => 403 ) );
}
myplugin_send_message();
```

## Attack methodology

Resource exhaustion through global sessions

Security bulletins:
- CWE-770, Allocation of Resources Without Limits or Throttling

- **Session on every request → no page cache → no free PHP workers.** By default `session_start()` sends `Cache-Control: no-store, no-cache`, so pages a cache would have answered run WordPress for every visit. A small flood of ordinary page views can then occupy every PHP worker. Fix: no session outside the one flow that needs it.
- **One session ID → queued requests → stalled site and failed loopbacks.** PHP locks session data, so requests with the same session cookie run one at a time. An attacker sends many in parallel, and each one holds a PHP worker while it waits. WordPress waits on the same lock: the REST API check in Site Health sends the administrator's cookies back to the site while its own request holds the session, and times out. Fix: call `session_write_close()` as soon as the session data is read or written, and before any HTTP request.
