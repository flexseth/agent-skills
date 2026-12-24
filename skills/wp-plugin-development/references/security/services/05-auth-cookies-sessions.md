# External Services: Logins, Session Tokens, and Auth Cookies

**Prohibited**

- Creating session tokens (`WP_Session_Tokens`), logging users in with `wp_set_auth_cookie()`, or reading authentication cookies or sending them to another service, unless that is the feature's stated purpose and the user has been told what happens (see Exceptions).
- Logging in the user a request names without proof that the visitor is that user. An ID, a username, or an email address is not proof.
- Storing a login token in plain text, accepting it twice, or writing it to a log.

**Required**

- Make every login token random (`random_bytes()`), store only its hash, bind it to one user and one purpose, and give it a short expiry. A user ID in the link may only select the stored record; the token that matches that record decides who is logged in.
- Compare the hash with `hash_equals()`. Then delete the token before logging the user in, and continue only if the delete succeeded, so two requests at the same moment cannot both use it.
- Send the token only to the address on the account. After the login, redirect with `wp_safe_redirect()` and `exit` to a URL without the token (SVC-3).
- `wp_set_auth_cookie()` does not run the checks that other plugins attach to the `authenticate` filter, which can include two-factor checks. A login feature must run them, or say in the readme that it does not.
- To call another service, use the plugin's own credentials for that service, not the user's cookies, and document the service in the readme (SVC-1).

**Exceptions** (document the justification in code and in the readme)

- A login feature, such as passwordless login or single sign-on, when that is the feature's stated purpose and the user has been told what happens. The purpose permits the feature; it does not replace the safeguards above.
- Reading an auth cookie, or sending it to another service, when that is the feature's stated purpose, the user has been told, and the feature cannot work without the cookie. Never store the cookie, and never log or print it (IN-5). If it is sent, name the service that receives it (SVC-1), and send it only to that one fixed host with TLS verification on (SVC-2).

## Code

Shows: a login link, for a feature whose stated purpose is passwordless login. It logs in whoever opens it first, so it is only as private as the mailbox; opening a valid link while logged in switches to the linked account. The first request to open the link uses it up, and mail scanners and link previews make such requests. If the plugin's users sit behind such tools, show a confirmation button on GET and use the token up on POST. The sample does not run the `authenticate` checks, so the readme must say so.

```php
// Unsafe, in an admin_post_nopriv_ handler: uid=1 logs any visitor in as user 1, usually an administrator.
wp_set_auth_cookie( absint( $_GET['uid'] ) );

// Safe, to create the link: a random token, stored as a hash on one user, for logins only, valid for 15 minutes.
function myplugin_create_login_link( $user_id ) {
	$token  = bin2hex( random_bytes( 32 ) );
	$record = array(
		'hash'    => hash( 'sha256', $token ),
		'expires' => time() + 15 * MINUTE_IN_SECONDS,
	);
	update_user_meta( $user_id, 'myplugin_login_token', $record );
	return admin_url( 'admin-post.php?action=myplugin_login&uid=' . (int) $user_id . '&token=' . $token );
}

// Safe, to open the link: uid only selects the stored record. The token must match it, and only one request can delete it.
add_action( 'admin_post_nopriv_myplugin_login', 'myplugin_handle_login_link' );
add_action( 'admin_post_myplugin_login', 'myplugin_handle_login_link' ); // For a visitor who is already logged in.
function myplugin_handle_login_link() {
	// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- The single-use token is the proof.
	$user_id = absint( wp_unslash( $_GET['uid'] ?? 0 ) );
	// phpcs:ignore WordPress.Security.NonceVerification.Recommended, WordPress.Security.ValidatedSanitizedInput.InputNotSanitized -- Secret: hashed and compared only.
	$token  = wp_unslash( $_GET['token'] ?? '' );
	$record = get_user_meta( $user_id, 'myplugin_login_token', true );
	if (
		! is_string( $token )
		|| ! is_array( $record )
		|| time() >= $record['expires']
		|| ! hash_equals( $record['hash'], hash( 'sha256', $token ) )
		|| ! delete_user_meta( $user_id, 'myplugin_login_token', $record )
	) {
		wp_die( esc_html__( 'This link is not valid.', 'myplugin' ), '', array( 'response' => 403 ) );
	}

	$user = get_userdata( $user_id );
	wp_set_auth_cookie( $user->ID );
	do_action( 'wp_login', $user->user_login, $user );
	wp_safe_redirect( admin_url() );
	exit;
}
```

Shows: a request to another service.

```php
// Unsafe: the service receives the user's login cookies and can act as that user on this site.
wp_remote_post( 'https://api.example.com/v1/sync', array( 'cookies' => $_COOKIE ) );

// Safe: the plugin authenticates with its own key.
$headers = array( 'Authorization' => 'Bearer ' . get_option( 'myplugin_service_key', '' ) );
wp_remote_post( 'https://api.example.com/v1/sync', array( 'headers' => $headers ) );
```

## Attack methodology

Authentication bypass and stolen login cookies

Security bulletins:
- CWE-288, Authentication Bypass Using an Alternate Path or Channel
- OWASP A07:2021, Identification and Authentication Failures
- CWE-201, Insertion of Sensitive Information Into Sent Data
- OWASP A01:2021, Broken Access Control

- **Request-chosen user ID → login as administrator → site takeover.** The attacker opens the link with `uid=1` and receives a valid login cookie for user 1, with no password. From there they can install a plugin and run code. `absint()` makes the ID well-formed; it proves nothing about the visitor. Fix: log in only the user whose stored, unexpired token matches, and use that token up first.
- **Forwarded cookies → replay → action as the user.** Anyone who can read the service's requests or logs takes a `wordpress_logged_in_*` cookie and is that user on the site until the session ends. No password is needed. Fix: send the plugin's own credentials.
