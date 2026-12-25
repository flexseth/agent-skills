# Files: Paths, Reads, and Deletes

**Prohibited**

- Without the checks below: a destructive operation (`unlink()`, `rmdir()`, `wp_delete_file()`) on any path that is not written in the code, such as a request value, a stored option, or a database row; or reading or serving a request-chosen file (`readfile()`, `file_get_contents()`). Joining the value to a fixed folder is not a check.

**Required**

- For a browser request, check a nonce and a capability first (IN-1). Use the capability that the feature's own screen requires. For cron, WP-CLI, and other transports, see IN-6. A download offered to logged-out visitors has neither to check; every other rule here still applies.
- Reject stream wrappers in request-supplied paths: stop when `wp_is_stream( strtolower( $path ) )` is true. Lowercase the value first, because `wp_is_stream()` is case-sensitive and PHP also opens `PHAR://`. Then call `realpath()`, which returns `false` for a wrapper, before any `file_exists()`, `is_file()`, or similar call on the path. On PHP 7.4, those calls deserialize the metadata of a `phar://` archive (FILE-4).
- Before any of these operations, resolve the base (a folder set in the code) and the target with `realpath()`, and confirm the target starts with the base plus a trailing separator. Without the separator, `/myplugin-other` passes as `/myplugin`. Then use the resolved path. For deletes only, core's `wp_delete_file_from_directory()` makes this boundary check.
- Confirm that this feature created the target. Being inside the folder is not enough. Check the plugin's own record first. Use a strict naming pattern only where files exist that no record lists, such as files older than the record, and then prefer adding those files to the record once: another file can match a pattern too. If the checks refuse a kind of link that worked before, such as one with a full path, tell the user.
- Apply the same checks to every entry of a recursive delete. A path that the code itself got from `wp_tempnam()` or `wp_handle_upload()` in the same request already meets them.
- After a recorded file is deleted, remove its name from the record.
- Do not rely on sanitizing. `sanitize_file_name()` and `sanitize_text_field()` clean a value; they do not make it safe as a path. The control is the boundary check and the feature's own record.

**Exceptions:** None.

## Code

Shows: resolve and check the path before a delete. A name read from an option or a database row goes through the same function. `$dir` is the folder the plugin created for its exports, for example `wp-content/uploads/myplugin`.

```php
// Unsafe: file=../../../wp-config.php leaves the folder, so the request can delete any file PHP can delete.
unlink( $dir . '/' . $_POST['file'] );

// Safe: returns a resolved path only for a file inside the folder whose name the plugin saved in this option when it created the export.
function myplugin_resolve_export( $dir, $name ) {
	if ( '' === $name || wp_is_stream( strtolower( $name ) ) ) {
		return false;
	}
	if ( ! in_array( $name, (array) get_option( 'myplugin_exports', array() ), true ) ) {
		return false;
	}
	$base   = realpath( $dir );
	$target = realpath( $dir . '/' . $name );
	if ( false === $base || false === $target || 0 !== strpos( $target, $base . DIRECTORY_SEPARATOR ) ) {
		return false;
	}
	// A link to another file in the folder resolves to that file's path, not to the recorded one.
	return wp_normalize_path( $base . '/' . $name ) === wp_normalize_path( $target ) && is_file( $target ) ? $target : false;
}

// Safe: the admin-post handler checks the nonce, the capability, and the path before the delete.
check_admin_referer( 'myplugin_delete_export' );
if ( ! current_user_can( 'manage_options' ) ) {
	wp_die( esc_html__( 'Operation not allowed.', 'myplugin' ), '', array( 'response' => 403 ) );
}
$name = sanitize_text_field( wp_unslash( $_POST['file'] ?? '' ) );
$file = myplugin_resolve_export( $dir, $name );
if ( false === $file || ! wp_delete_file( $file ) ) {
	wp_die( esc_html__( 'The file could not be deleted.', 'myplugin' ), '', array( 'response' => 400 ) );
}
// A name left in the record stays listed, and a later file with that name would pass the check.
$exports = array_diff( (array) get_option( 'myplugin_exports', array() ), array( $name ) );
update_option( 'myplugin_exports', array_values( $exports ) );
```

Shows: serve a file through the same check. If the export is private, `$dir` must also refuse direct requests (FILE-2), or the handler can be bypassed.

```php
// Unsafe: the same traversal downloads wp-config.php.
readfile( $dir . '/' . $_GET['file'] );

// Safe: the same checks, then a fixed type and name, sent as a download so the browser does not render the file.
check_admin_referer( 'myplugin_download_export' );
if ( ! current_user_can( 'manage_options' ) ) {
	wp_die( esc_html__( 'Operation not allowed.', 'myplugin' ), '', array( 'response' => 403 ) );
}
$file = myplugin_resolve_export( $dir, sanitize_text_field( wp_unslash( $_GET['file'] ?? '' ) ) );
if ( false === $file ) {
	wp_die( esc_html__( 'File not found.', 'myplugin' ), '', array( 'response' => 404 ) );
}
nocache_headers();
header( 'Content-Type: application/octet-stream' );
header( 'Content-Disposition: attachment; filename="myplugin-export.json"' );
header( 'X-Content-Type-Options: nosniff' );
// phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_readfile -- Path checked by myplugin_resolve_export().
readfile( $file );
exit;
```

Limits of the check: `realpath()` returns `false` for a file that does not exist, so it cannot approve a path the plugin is about to create; give new files a plugin-built name (FILE-2). The check also does not hold if another user can change the folder between the check and the use, so keep the folder writable only by the site.

## Attack methodology

Path traversal

Security bulletins:
- CWE-22, Improper Limitation of a Pathname to a Restricted Directory (Path Traversal)
- OWASP A01:2021, Broken Access Control
- CWE-73, External Control of File Name or Path
- OWASP A04:2021, Insecure Design

- **`../` in a file name → `wp-config.php` deleted → installer opens → site takeover.** The attacker sends `file=../../../wp-config.php` to the delete handler. Without that file, WordPress sends every visitor to `wp-admin/setup-config.php`. The attacker completes the setup with a database they control, becomes administrator, and installs a plugin that runs their code. Fix: resolve the path, confirm it is inside the plugin's folder, and accept only files the feature recorded.
- **`../` in a download → `wp-config.php` disclosed → credentials stolen.** The same value sent to the download handler returns the database password and the secret keys. Fix: the same check before `readfile()`, behind a nonce and capability check.
