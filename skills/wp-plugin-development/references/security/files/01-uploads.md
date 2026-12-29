# Files: Uploads

**Prohibited**

- Adding executable or active file types to `upload_mimes`: PHP variants, HTML, JavaScript, `.htaccess`, or unsanitized SVG. The filter applies to every upload on the site, not only to the plugin's own form.
- Using `ALLOW_UNFILTERED_UPLOADS`. While it is on, users with the `unfiltered_upload` capability (administrators, or super admins on multisite) can store any file type, even when `wp_handle_upload()` is given a `mimes` allowlist.
- Storing an upload with `move_uploaded_file()` under the name the browser sent, or deciding what it is from `$_FILES['...']['name']` or `['type']`. The sender chooses both.
- Passing `'test_type' => false`. It turns off the extension and content check, and a `.php` file is stored as it is.

**Required**

- Check a nonce and a capability before touching the file (IN-1). Use the capability the feature needs, for example `manage_options` for a site setting or `upload_files` for media. A form open to logged-out visitors has no capability to check; every other rule here still applies to it.
- Prefer `wp_handle_upload()`, or `media_handle_upload()` when the file belongs in the Media Library, over `move_uploaded_file()`. If `move_uploaded_file()` is unavoidable, check the content and the extension on the server against an allowlist, and store the file under a name the plugin builds. A JSON file that is only read and not kept, such as a settings import, follows FILE-4.
- When the feature accepts only certain types, pass a `mimes` allowlist that names them, and offer only those types on the form. Without one, or with an empty array, the site's full list applies, and for users with `unfiltered_html` that includes HTML and JavaScript.
- Check the result and stop on failure: `wp_handle_upload()` returns an array with an `error` key, `media_handle_upload()` returns a `WP_Error`.
- The stored file is public, because it lands in the uploads folder. For private documents, follow FILE-2.

**Exceptions**

- SQL imports an administrator uploads for a backup or migration feature. Read the file from PHP's temporary location instead of calling `wp_handle_upload()`, which would give the dump a URL. The checks it needs are in `../database/06-sql-imports.md`.
- SVG, only when the feature needs vector images. Behind the same nonce and capability checks, sanitize the temporary file on the server with a maintained SVG sanitizer, write the clean result back, stop if either step fails, and only then call `wp_handle_upload()`. Listing `svg` in `mimes` alone does not make core accept it, because the type must also be in the site-wide list: add it to `upload_mimes` just before that call, and remove the filter right after. State the reason in a code comment, and in the readme when users are affected.

## Code

Shows: a logo upload that stores whatever the browser sends, a filter that opens every upload form to active types, and the same upload limited to three image types.

```php
// Unsafe: no nonce or capability check, and the browser chooses the file name and extension.
add_action( 'admin_post_myplugin_upload_logo', 'myplugin_save_logo' );
function myplugin_save_logo() {
	$uploads = wp_upload_dir();
	$name    = $_FILES['logo']['name'];
	move_uploaded_file( $_FILES['logo']['tmp_name'], $uploads['path'] . '/' . $name );
	update_option( 'myplugin_logo', $uploads['url'] . '/' . $name );
}

// Unsafe: every upload form on the site now accepts PHP files, and SVG files that can carry script.
add_filter( 'upload_mimes', 'myplugin_upload_mimes' );
function myplugin_upload_mimes( $mimes ) {
	$mimes['php'] = 'text/x-php';
	$mimes['svg'] = 'image/svg+xml';
	return $mimes;
}

// Safe: nonce and capability first, then WordPress checks the type against a short allowlist.
add_action( 'admin_post_myplugin_upload_logo', 'myplugin_upload_logo' );
function myplugin_upload_logo() {
	check_admin_referer( 'myplugin_upload_logo' );
	if ( ! current_user_can( 'manage_options' ) ) {
		wp_die( esc_html__( 'Operation not allowed.', 'myplugin' ), '', array( 'response' => 403 ) );
	}
	if ( ! isset( $_FILES['logo'] ) ) {
		wp_die( esc_html__( 'No file uploaded.', 'myplugin' ), '', array( 'response' => 400 ) );
	}

	$upload = wp_handle_upload(
		$_FILES['logo'], // phpcs:ignore WordPress.Security.ValidatedSanitizedInput.InputNotSanitized -- wp_handle_upload() validates the upload.
		array(
			'test_form' => false, // Not a nonce check; see below.
			'mimes'     => array(
				'jpg|jpeg' => 'image/jpeg',
				'png'      => 'image/png',
				'webp'     => 'image/webp',
			),
		)
	);
	if ( isset( $upload['error'] ) ) {
		wp_die( esc_html( $upload['error'] ), '', array( 'response' => 400 ) );
	}

	update_option( 'myplugin_logo', esc_url_raw( $upload['url'] ) );
	wp_safe_redirect( admin_url( 'options-general.php?page=myplugin' ) );
	exit;
}
```

`test_form` only compares `$_POST['action']` with `wp_handle_upload`. A handler with its own action name has to turn it off, and neither value protects against CSRF; `check_admin_referer()` does. For the Media Library, pass the same overrides as the fourth argument of `media_handle_upload()`.

## Attack methodology

Unrestricted file upload

Security bulletins:
- CWE-434, Unrestricted Upload of File with Dangerous Type
- OWASP A04:2021, Insecure Design
- CWE-79, Improper Neutralization of Input During Web Page Generation (Cross-site Scripting)
- OWASP A03:2021, Injection

- **PHP file sent as a logo → stored in uploads under its own name → code execution → site takeover.** Any logged-in user can reach the `admin_post_` action, so a subscriber posts `shell.php` with the type `image/png`. The handler keeps the name, and the file gets a predictable address in the uploads folder. Unless the server blocks PHP there, opening that address runs the attacker's code with the site's own access to files and database. Fix: check the nonce and capability, and let `wp_handle_upload()` reject anything outside a `mimes` allowlist.
- **SVG with a script → opened at its own address → stored XSS.** With `svg` in `upload_mimes`, an author adds an image that contains `<script>` to the Media Library and sends an administrator the link. Opened directly, the file runs the script on the site's own origin, in the administrator's session. Fix: leave SVG out, or sanitize every file on the server before it is stored.
