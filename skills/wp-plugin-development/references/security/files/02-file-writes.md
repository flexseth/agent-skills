# Files: Writing Files

## Contents

- Rules: Prohibited, Required, Exceptions (drop-ins, backup archives, temporary files, root-level files)
- Code: writing a data file, using a temporary file
- Attack methodology: request-chosen file name, world-writable file

**Prohibited**

- Writing executable code (`.php`, `.phtml`, `.phar`, etc.) to disk. The only exception is a drop-in, below.
- Storing persistent data in the plugin directory. It is replaced on every update and is often not writable.
- Letting a request value choose the folder, the file name, or the extension, even after sanitizing. Uploaded files follow FILE-1.
- Setting file or directory permissions to world-writable (`0777`, `0666`). Let WordPress defaults apply (`wp_mkdir_p()`, and `FS_CHMOD_DIR` / `FS_CHMOD_FILE` once `WP_Filesystem()` has run).

**Required**

- By default, write files only under a plugin-specific directory in `wp_upload_dir()['basedir']`, with a name and extension the plugin builds, in a format the server does not execute (JSON, CSV, plain text). A feature that writes one file per run, such as an export, builds a new name each time, for example from the date and a random string. A name the user types is a label to store and show, not the file name. Uploads stored under FILE-1 are exempt from this location and naming rule.
- Create the directory with `wp_mkdir_p()`. Check its result, `wp_upload_dir()['error']`, and the result of the write, and stop when any of them fails.
- Treat uploads as public: most servers serve the folder directly. Keep private data, such as an export of email addresses, where no URL reaches it: in the database, outside the web root (not in a temporary folder, which the server can clear), or in a folder the server is confirmed to deny (request a test file by URL and expect a refusal). An unguessable name is a useful extra, not protection.
- Let people download private data only through a handler that checks a nonce and a capability (FILE-3) and returns nothing but what this feature saved. When the data is in the database, look the requested ID up in the plugin's own list, and never use a request value as an option or table name (IN-6). The handler does not replace the protected location: while the file is still public, its URL bypasses the check.
- Do not rely on sanitizing. `sanitize_file_name()` cleans a name; it does not make the name safe as a path or decide its extension. The control is a name the plugin builds, or a boundary check (FILE-3).

**Exceptions**

Each one needs a functional reason, documented in a code comment, and in the readme when users are affected. Each one still uses a path the request cannot change, default permissions, and checked results.

- **Drop-ins** such as `object-cache.php` or `advanced-cache.php`, for a caching feature, because core loads them only from `WP_CONTENT_DIR`. Copy a file that ships with the plugin, never code built from settings or request values. Write one only on an explicit administrator action (nonce and capability checked), and remove it when the feature is turned off.
- **Backup archives**, for a backup or migration feature. They are private data, so the rule above applies: write them outside the web root where the host allows it. Otherwise give the archive an unguessable name, block direct requests to the folder, and confirm the block. `.htaccess` rules do not apply on nginx, so say in the readme which server rule is needed. If neither location is available, do not keep the archive on the server.
- **Temporary files** from `wp_tempnam()`, for a step that needs a real file. Delete them on every path, including failure.
- **Root-level files** that an integration requires, such as a service verification file, because the service requests a fixed URL. Create them only on an explicit administrator action (nonce and capability checked), with a fixed name and a non-executable extension.

## Code

Shows: write one data file to the plugin's own uploads directory, under a name the request cannot change. The catalog is public; private data must not be written here, because anyone can request this URL.

```php
/*
 * Unsafe: no nonce or capability check, and the request names the file.
 * sanitize_file_name() returns shell.php unchanged, the server runs PHP in the
 * plugin folder, an update deletes the file, and 0777 lets every account rewrite it.
 */
$target = plugin_dir_path( __FILE__ ) . sanitize_file_name( wp_unslash( $_POST['name'] ?? '' ) );
file_put_contents( $target, wp_unslash( $_POST['data'] ?? '' ) );
chmod( $target, 0777 );

// Safe: nonce and capability first, then a fixed name, a data format, default permissions, and checked results.
check_admin_referer( 'myplugin_export' );
if ( ! current_user_can( 'manage_options' ) ) {
	wp_die( esc_html__( 'Operation not allowed.', 'myplugin' ), '', array( 'response' => 403 ) );
}
$uploads = wp_upload_dir();
$dir     = trailingslashit( $uploads['basedir'] ) . 'myplugin';
if ( $uploads['error'] || ! wp_mkdir_p( $dir ) ) {
	wp_die( esc_html__( 'Storage is unavailable.', 'myplugin' ), '', array( 'response' => 500 ) );
}
$json = wp_json_encode( get_option( 'myplugin_public_catalog', array() ) );
// phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents -- Fixed path in the plugin's own uploads directory.
if ( false === $json || false === file_put_contents( $dir . '/catalog.json', $json ) ) {
	wp_die( esc_html__( 'The file could not be written.', 'myplugin' ), '', array( 'response' => 500 ) );
}
```

Shows: use a temporary file and delete it on every path. `myplugin_parse_csv()` is a hypothetical parser that needs a file path.

```php
// Unsafe: a predictable name in a shared folder, and the early return leaves the data behind.
function myplugin_read_rows( $csv ) {
	$tmp = sys_get_temp_dir() . '/myplugin-import.csv';
	file_put_contents( $tmp, $csv );
	$rows = myplugin_parse_csv( $tmp );
	if ( ! $rows ) {
		return new WP_Error( 'myplugin_import', __( 'The file has no rows.', 'myplugin' ) );
	}
	unlink( $tmp );
	return $rows;
}

// Safe: a uniquely named file, deleted after a return or an exception. Do not exit or wp_die() in the try: finally would not run.
function myplugin_read_rows_safely( $csv ) {
	require_once ABSPATH . 'wp-admin/includes/file.php'; // Not loaded on the front end, in REST requests, or in cron.
	$tmp = wp_tempnam( 'myplugin-import' );
	try {
		// phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents -- Path from wp_tempnam().
		if ( false === file_put_contents( $tmp, $csv ) ) {
			return new WP_Error( 'myplugin_import', __( 'The file could not be written.', 'myplugin' ) );
		}
		return myplugin_parse_csv( $tmp );
	} finally {
		wp_delete_file( $tmp );
	}
}
```

## Attack methodology

Request-chosen file name

Security bulletins:
- CWE-73, External Control of File Name or Path
- CWE-434, Unrestricted Upload of File with Dangerous Type
- OWASP A04:2021, Insecure Design
- CWE-732, Incorrect Permission Assignment for Critical Resource

- **Request-chosen name → PHP file in the web root → code execution → site takeover.** The handler checks neither a nonce nor a capability, so any logged-in user can send `name=shell.php` with PHP code as `data`. The name is well-formed, so `sanitize_file_name()` keeps it. The attacker opens `/wp-content/plugins/myplugin/shell.php`, the server runs it, and the code reads `wp-config.php` and creates an administrator. Fix: a name and extension the plugin builds, a data format, the plugin's uploads directory, and a nonce and capability check.
- **World-writable file → another account on the server rewrites it → altered content or code.** On shared hosting, `0777` lets a different, already compromised account change a file this site serves or runs. Fix: leave the default permissions in place.
