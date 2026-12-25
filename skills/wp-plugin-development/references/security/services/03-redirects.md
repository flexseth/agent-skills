# External Services: Safe Redirects

**Prohibited**

- Passing a request-supplied URL to `wp_redirect()`. It sends the visitor to any host.
- Redirecting without `exit`. `wp_redirect()` and `wp_safe_redirect()` only send a header, so the code after them still runs.
- Adding a host to `allowed_redirect_hosts` from input, or from a setting that anyone other than an administrator can change.

**Required**

- Redirect with `wp_safe_redirect()` followed by `exit`, so request-supplied URLs can't send users to other hosts. It accepts only the site's own host and hosts added through the `allowed_redirect_hosts` filter.
- Choose the fallback with `wp_validate_redirect( $url, $fallback )`. Otherwise `wp_safe_redirect()` sends a rejected URL to `admin_url()`. Replace an empty URL with the fallback yourself: neither function does, and then no redirect is sent.

**Exceptions**

- Extra hosts, when an integration must send visitors to a named service on another domain. Write each host as a fixed string in an `allowed_redirect_hosts` callback; when the administrator has to name the host (single sign-on), read it from a setting that only administrators can save. Document the reason in code, and in the readme when users are affected.

## Code

Shows: a plugin's login page that sends the visitor on to the address in the link after login.

```php
// Unsafe: the link decides the host, and without exit the rest of the page still runs.
if ( is_page( 'members' ) && is_user_logged_in() && isset( $_GET['redirect_to'] ) ) {
	wp_redirect( $_GET['redirect_to'] );
}

// Safe: a missing value or a host that is not allowed leads to the fallback, and exit ends the request.
add_action( 'template_redirect', 'myplugin_redirect_after_login' );
function myplugin_redirect_after_login() {
	if ( ! is_page( 'members' ) || ! is_user_logged_in() ) {
		return;
	}

	$fallback = home_url( '/account/' );
	// phpcs:ignore WordPress.Security.NonceVerification.Recommended, WordPress.Security.ValidatedSanitizedInput.InputNotSanitized -- Changes no data, and the next line sanitizes the value.
	$target = wp_unslash( $_GET['redirect_to'] ?? '' );
	$target = is_string( $target ) ? esc_url_raw( $target, array( 'http', 'https' ) ) : '';

	wp_safe_redirect( wp_validate_redirect( $target ? $target : $fallback, $fallback ) );
	exit;
}
```

Shows: the exception, one extra host for a named integration.

```php
// Unsafe: in the filter callback, a setting that editors can save decides which host visitors are sent to.
$hosts[] = get_option( 'myplugin_course_host' );

// Safe: the host is a fixed string.
function myplugin_allow_course_host( $hosts ) {
	$hosts[] = 'learn.example.com'; // Members return to the course platform after login.
	return $hosts;
}

// Safe: the handler from the first sample, with the filter added right before the redirect, so that only this redirect accepts the host.
function myplugin_redirect_after_login() {
	if ( ! is_page( 'members' ) || ! is_user_logged_in() ) {
		return;
	}

	$fallback = home_url( '/account/' );
	// phpcs:ignore WordPress.Security.NonceVerification.Recommended, WordPress.Security.ValidatedSanitizedInput.InputNotSanitized -- Changes no data, and the next line sanitizes the value.
	$target = wp_unslash( $_GET['redirect_to'] ?? '' );
	$target = is_string( $target ) ? esc_url_raw( $target, array( 'http', 'https' ) ) : '';

	add_filter( 'allowed_redirect_hosts', 'myplugin_allow_course_host' );
	wp_safe_redirect( wp_validate_redirect( $target ? $target : $fallback, $fallback ) );
	exit;
}
```

## Attack methodology

Open redirect

Security bulletins:
- CWE-601, URL Redirection to Untrusted Site
- OWASP A01:2021, Broken Access Control
- CWE-698, Execution After Redirect (EAR)

- **Link on the real domain → login → copy of the login page → stolen password.** The attacker emails `https://example.com/members/?redirect_to=https://examp1e.com/login/`. The visitor sees the site's own domain, logs in, and is sent to a copy of the page that says the password was wrong. They type it again, this time for the attacker. Fix: `wp_safe_redirect()` with a fallback on the site.
- **Redirect without `exit` → protected page in the response → data disclosure.** A members-only page redirects logged-out visitors but does not stop. The browser follows the redirect, but a client that ignores it receives the full page in the response body. Fix: `exit` after every redirect.
