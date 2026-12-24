# Files: Includes and Remote Code

**Prohibited**

- `include` or `require` (and the `_once` forms) of a user-controlled or remote path. User-controlled means a request value, a shortcode or block attribute, an option, post meta, or a remote response.
- Building an include path from such a value. A folder in front of it or `.php` after it only narrows which files can be chosen.
- Downloading and executing third-party code: including a downloaded file, unzipping a package into `plugins/`, `mu-plugins/`, or `themes/`, or evaluating a response (FILE-6). Features that install through core's installer on an explicit administrator action, and permitted updates, follow Operational and Lifecycle Safeguards in `security.md`.

**Required**

- Choose the file with a fixed map from allowed keys to files inside the plugin. For an unknown key, load nothing or a fixed default. In a shortcode or block, print a message instead of calling `wp_die()`, which ends the whole page. IN-6 has the general rule for request-selected paths.
- Do not rely on sanitizing. `sanitize_file_name()` and `sanitize_text_field()` clean a value; they do not make it safe as an include target. The control is a fixed map.
- Ship all the code the plugin runs, including libraries and add-ons, in the plugin itself.
- Treat a remote response as data: decode it as JSON and validate it. Never include it, evaluate it, or save it as a file PHP can run.

**Exceptions:** None.

## Code

Shows: a request value picks a key from a fixed map, never a path.

```php
/*
 * Unsafe: sanitize_text_field() keeps `../`, so the request can include any file
 * the server can read. PHP runs the code in it, whatever its extension is.
 */
$view = sanitize_text_field( wp_unslash( $_GET['view'] ?? '' ) );
include plugin_dir_path( __FILE__ ) . 'views/' . $view;

// Safe: every path is written in the code, and an unknown key stops the request.
function myplugin_render_page() {
	if ( ! current_user_can( 'manage_options' ) ) {
		wp_die( esc_html__( 'Operation not allowed.', 'myplugin' ), '', array( 'response' => 403 ) );
	}

	$views = array(
		'overview' => __DIR__ . '/views/overview.php',
		'reports'  => __DIR__ . '/views/reports.php',
	);
	// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- Read-only: picks a screen, changes nothing.
	$view = sanitize_key( wp_unslash( $_GET['view'] ?? 'overview' ) );
	if ( ! isset( $views[ $view ] ) ) {
		wp_die( esc_html__( 'Invalid request.', 'myplugin' ), '', array( 'response' => 400 ) );
	}
	require $views[ $view ];
}
```

Shows: code ships with the plugin instead of being fetched at runtime.

```php
// Unsafe: the site runs whatever the remote server sends, today and after that server is breached.
$helper = download_url( 'https://cdn.example.com/helper.php' );
include $helper;

WP_Filesystem();
$package = download_url( 'https://cdn.example.com/addon.zip' );
unzip_file( $package, WP_PLUGIN_DIR . '/myplugin-addon' );

// Safe: both files are part of the plugin and change only when the plugin is updated.
require_once __DIR__ . '/includes/helper.php';
require_once __DIR__ . '/includes/addon.php';
```

## Attack methodology

Local file inclusion

Security bulletins:
- CWE-98, Improper Control of Filename for Include/Require Statement in PHP Program (PHP Remote File Inclusion)
- OWASP A03:2021, Injection

- **Uploaded image with PHP in its metadata → request-built include path → code execution.** The attacker uploads a real JPEG that has PHP code in a metadata field. It is a valid image, so the upload is accepted, and it does nothing when a browser requests it. They then send `view=../../../uploads/2026/01/photo.jpg`, and `include` runs the code inside it. Fix: a fixed map from keys to plugin files.

Remote code pulled at runtime

Security bulletins:
- CWE-829, Inclusion of Functionality from Untrusted Control Sphere
- CWE-494, Download of Code Without Integrity Check
- OWASP A08:2021, Software and Data Integrity Failures
- Plugin Directory Guideline 8, Plugins may not send executable code via third-party systems

- **Breached or expired download host → changed file → code execution on every site.** The attacker takes over `cdn.example.com` and replaces `helper.php`. Every site that runs the plugin downloads and includes it, with no plugin update for anyone to review. Fix: ship the code in the plugin, and fetch only data.
