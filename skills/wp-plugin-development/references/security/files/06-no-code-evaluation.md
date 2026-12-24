# Files: No Code Evaluation or Custom Code Boxes

**Prohibited**

- Features that let users insert arbitrary PHP, JavaScript, or CSS to be executed or output on the site: snippet managers, "custom code" fields, header and footer script boxes. Limiting the box to administrators does not make it acceptable: whoever can change that one setting, by any route, controls what the site runs or shows.
- `eval()`, `create_function()`, and `assert()` with string code, whatever the source of the string. On PHP 7.4, `assert()` can evaluate a string argument as code. For `include` and `require`, see FILE-5.

**Required**

- When asked for such a box, do not add it. Say why, and build an alternative below that does what the user needs.
- Do not rely on sanitizing. No sanitizer makes a user-supplied string safe to run as code. The control is not offering the feature.
- Offer structured settings instead (colors, sizes, toggles): one field per value, each validated for its type with `sanitize_hex_color()`, a number in a fixed range, or an allowlist of units. When a number has a unit, validate the unit first, then use a range and a default that fit it. An empty or invalid value gets the default.
- Build the CSS in plugin code from those values, validate them again at output, and deliver it with `wp_add_inline_style()`. That function is not a sanitizer: it does not validate the CSS it is given.
- Save the settings through the Settings API with a `sanitize_callback`, or in a handler that checks a capability and a nonce (IN-1).
- Give developers actions and filters, so custom code lives in their own plugin or theme.
- For free-form CSS, send users to Additional CSS in WordPress core, which requires `edit_css`.

**Exceptions:** None.

## Code

Shows: a hook replaces a "custom PHP" setting.

```php
// Unsafe: the option is a program. Whoever can change it, by any route, runs PHP on the server.
eval( get_option( 'myplugin_php_snippet', '' ) );

// Safe: developers change the value from their own plugin, and nothing stored is executed.
$price = (float) apply_filters( 'myplugin_price', $price, $product_id );
```

Shows: structured settings replace free-form JavaScript and CSS boxes.

```php
// Unsafe: both boxes are printed on every page exactly as they were saved.
add_action( 'wp_head', 'myplugin_print_custom_code' );
function myplugin_print_custom_code() {
	echo '<script>' . get_option( 'myplugin_custom_js', '' ) . '</script>';
	echo '<style>' . get_option( 'myplugin_custom_css', '' ) . '</style>';
}

/*
 * Safe: each setting is one typed value. The form prints settings_fields( 'myplugin' )
 * and posts to options.php, which checks the nonce and manage_options.
 */
add_action( 'admin_init', 'myplugin_register_settings' );
function myplugin_register_settings() {
	register_setting( 'myplugin', 'myplugin_style', array( 'sanitize_callback' => 'myplugin_sanitize_style' ) );
}

function myplugin_sanitize_style( $input ) {
	$input = is_array( $input ) ? $input : array();
	$color = is_string( $input['color'] ?? null ) ? sanitize_hex_color( $input['color'] ) : '';
	$width = filter_var( $input['width'] ?? '', FILTER_VALIDATE_INT ); // False for an empty or non-numeric value.
	// The unit comes first, because it sets the range and the default of the width.
	$unit    = in_array( $input['unit'] ?? '', array( 'px', '%' ), true ) ? $input['unit'] : 'px';
	$max     = '%' === $unit ? 100 : 1200;
	$default = '%' === $unit ? 100 : 600;
	return array(
		'color'   => $color ? $color : '#1e1e1e',
		'width'   => $width >= 1 && $width <= $max ? $width : $default,
		'unit'    => $unit,
		'rounded' => ! empty( $input['rounded'] ),
	);
}

add_action( 'wp_enqueue_scripts', 'myplugin_enqueue_style' );
function myplugin_enqueue_style() {
	// Validated again here, because other code can change the option without the form.
	$style = myplugin_sanitize_style( get_option( 'myplugin_style', array() ) );
	$css   = sprintf(
		'.myplugin-box { color: %1$s; max-width: %2$d%3$s; border-radius: %4$s; }',
		$style['color'],
		$style['width'],
		$style['unit'],
		$style['rounded'] ? '8px' : '0'
	);
	wp_enqueue_style( 'myplugin', plugins_url( 'css/myplugin.css', __FILE__ ), array(), '1.0.0' );
	wp_add_inline_style( 'myplugin', $css );
}
```

## Attack methodology

Code injection and stored cross-site scripting

Security bulletins:
- CWE-95, Improper Neutralization of Directives in Dynamically Evaluated Code (Eval Injection)
- CWE-94, Improper Control of Generation of Code (Code Injection)
- CWE-79, Improper Neutralization of Input During Web Page Generation (Cross-site Scripting)
- OWASP A03:2021, Injection

- **CSRF or missing capability check → snippet option changed → code execution.** The handler that saves the snippet has no nonce, so a page the administrator visits submits the form for them, or it has no capability check, so a subscriber posts to it. The next request passes the attacker's PHP to `eval()`. Repairing that handler closes one route; any other bug that can write an option opens it again. Fix: remove the feature and offer hooks.
- **Changed script or CSS box → script on every page → admin takeover.** The attacker saves JavaScript in the script box, or `</style><script>` in the CSS box. When a logged-in administrator opens the site, the script runs in their session and can create a new administrator. Fix: typed settings, validated on save and again at output.
