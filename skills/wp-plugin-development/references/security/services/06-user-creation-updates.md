# External Services: Creating and Updating Users

**Prohibited**

- Letting a request choose an arbitrary role, user ID, or field to change. This includes passing `$_POST`, or an array built from its keys, to `wp_insert_user()` or `wp_update_user()`: both act on `ID`, `role`, `user_pass`, and `meta_input`, which can overwrite the stored capabilities.
- Treating a login check, a nonce, or a hidden form field as permission. `wp_insert_user()` and `wp_update_user()` do not check capabilities.
- Creating an account, or changing a role, email, or password, for anything other than the feature's stated purpose.

**Required**

- Require explicit authorization for every user creation or update. Verify the nonce on cookie-authenticated requests (IN-1), then the capability that matches the action:
  - create an account: `create_users`, plus `promote_users` when the request picks the role;
  - change a profile field, email, or password: `current_user_can( 'edit_user', $user_id )`. Do not change the current user's own email address: send them to their profile screen (`profile.php`), where WordPress saves a new address only after the link sent to it is opened;
  - change a role: `current_user_can( 'promote_user', $user_id )`. `edit_user` is not enough, because every user has it for their own account.
- Limit the change to the feature's purpose: take the role from a fixed allowlist of the roles the feature needs (IN-6), and name each field the code may change. Act only on the accounts the feature manages, as well as checking the capability: accounts in its own record, or accounts that have at least one role and whose every role is on a fixed list.
- Refuse an email address that sanitizing would change, because `sanitize_email()` can turn a mistyped address into a valid one that belongs to someone else.

**Exceptions** (document the justification in code, and in the readme when users are affected)

- Public registration, because a visitor has no account whose capabilities could be checked. Stop unless `get_option( 'users_can_register' )` is on, and set one fixed low-privilege role in code (`'role' => 'subscriber'`), never from the request. The nonce, the named fields, and the purpose limit still apply.
- An account that single sign-on creates at first login (SVC-5), because the visitor has no account yet. Create it only after the provider's response is verified and only for the identity it proves, with one fixed low-privilege role set in code. The named fields and the purpose limit still apply.

## Code

Shows: create an account with a role from a fixed list, after the nonce and capability checks.

```php
// Unsafe: the request picks every field, so role=administrator creates an administrator.
wp_insert_user( wp_unslash( $_POST ) );

// Safe: nonce, capabilities, a role from the list, and only the fields named here.
check_admin_referer( 'myplugin_add_member' );
if ( ! current_user_can( 'create_users' ) || ! current_user_can( 'promote_users' ) ) {
	wp_die( esc_html__( 'Operation not allowed.', 'myplugin' ), '', array( 'response' => 403 ) );
}
$new_role = sanitize_key( wp_unslash( $_POST['role'] ?? '' ) );
$login    = isset( $_POST['user_login'] ) && is_string( $_POST['user_login'] ) ? sanitize_user( wp_unslash( $_POST['user_login'] ), true ) : '';
$email    = isset( $_POST['email'] ) && is_string( $_POST['email'] ) ? trim( wp_unslash( $_POST['email'] ) ) : ''; // phpcs:ignore WordPress.Security.ValidatedSanitizedInput.InputNotSanitized -- Refused below if sanitizing would change it.
if ( ! in_array( $new_role, array( 'subscriber', 'contributor' ), true ) || '' === $login || sanitize_email( $email ) !== $email || ! is_email( $email ) ) {
	wp_die( esc_html__( 'Invalid request.', 'myplugin' ), '', array( 'response' => 400 ) );
}
$user_id = wp_insert_user(
	array(
		'user_login' => $login,
		'user_email' => $email,
		'user_pass'  => wp_generate_password(),
		'role'       => $new_role,
	)
);
if ( is_wp_error( $user_id ) ) {
	wp_die( esc_html__( 'The account could not be created.', 'myplugin' ), '', array( 'response' => 400 ) );
}
wp_new_user_notification( $user_id, null, 'user' ); // Emails a link to set the password.
```

Shows: change another member's email, only on an account the feature manages and only with the capability on it.

```php
// Unsafe: no nonce or capability check, so a request with ID=1 can change the administrator's email address.
wp_update_user( wp_unslash( $_POST ) );

// Safe: nonce, another user's account with only member roles, the capability on it, and one named field. A role change also needs promote_user and a list.
check_admin_referer( 'myplugin_save_member' );
$user_id = absint( wp_unslash( $_POST['user_id'] ?? 0 ) );
if ( get_current_user_id() === $user_id ) {
	wp_safe_redirect( admin_url( 'profile.php' ) ); // WordPress confirms a new address there before it saves it.
	exit;
}
$member  = get_userdata( $user_id );
$managed = $member && $member->roles && ! array_diff( $member->roles, array( 'subscriber', 'contributor' ) );
if ( ! $managed || ! current_user_can( 'edit_user', $user_id ) ) {
	wp_die( esc_html__( 'Operation not allowed.', 'myplugin' ), '', array( 'response' => 403 ) );
}
$email  = isset( $_POST['email'] ) && is_string( $_POST['email'] ) ? trim( wp_unslash( $_POST['email'] ) ) : ''; // phpcs:ignore WordPress.Security.ValidatedSanitizedInput.InputNotSanitized -- Refused below if sanitizing would change it.
$fields = array(
	'ID'         => $user_id,
	'user_email' => $email,
);
if ( sanitize_email( $email ) !== $email || ! is_email( $email ) || is_wp_error( wp_update_user( $fields ) ) ) {
	wp_die( esc_html__( 'The account could not be updated.', 'myplugin' ), '', array( 'response' => 400 ) );
}
```

## Attack methodology

Privilege escalation and account takeover

Security bulletins:
- CWE-266, Incorrect Privilege Assignment
- OWASP A04:2021, Insecure Design
- CWE-639, Authorization Bypass Through User-Controlled Key
- CWE-352, Cross-Site Request Forgery (CSRF)
- OWASP A01:2021, Broken Access Control

- **Role field in a registration form → administrator account → site takeover.** The form has a hidden `role` field set to `subscriber`. The attacker changes it to `administrator`, registers, logs in, and installs a plugin that runs their code. Sanitizing does not help, because `administrator` is a well-formed role name. An unrestricted option update reaches the same result through `default_role` (see "Chained Vulnerabilities" in `security.md`). Fix: set the role in code or take it from a fixed list.
- **Request-chosen user ID → changed email → password reset → account takeover.** A subscriber sends the administrator's user ID with an email address that they control and no account uses. They then request a password reset, and the link for the administrator's account arrives in their inbox. Without a nonce, a forged request from an administrator's browser does the same. Fix: verify the nonce *and* check `edit_user` on the submitted ID.
