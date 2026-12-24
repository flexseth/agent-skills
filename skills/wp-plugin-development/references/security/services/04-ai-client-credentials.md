# External Services: AI Features and Provider Keys

**Prohibited**

- Reading AI Client provider keys directly from `connectors_ai_*_api_key` options. Use the platform API.
- Rebuilding the platform's key lookup by checking the option, a constant, and an environment variable yourself. A key can be in any of the three, and handling it is the platform's job.

**Required**

- Build AI features on the WordPress AI Client (`wp_ai_client_prompt()`). It sends the prompt to a provider the site has configured and adds the key itself. The function is new in WordPress 7.0: require 7.0 in the plugin header and the readme, or call it only after `function_exists()`.
- Check the result with `is_wp_error()` before using it. The `generate_*()` methods return a `WP_Error` when no configured model fits the prompt, when AI is turned off for the site, and when the request fails.
- Say in the readme which content is sent to the AI provider the site has configured, and when (SVC-1). When the plugin uses one named provider instead, that provider is a fixed service, and the readme links its Terms of Service or Privacy Policy as SVC-1 requires.
- Keep protecting every other secret the plugin holds, such as the key for its own service. The AI Client handles only the AI provider keys; the plugin stays responsible for the rest (IN-5).

**Exceptions:** None.

## Code

Shows: an AJAX handler that summarizes a post, without the plugin ever holding a provider key.

```php
/*
 * Unsafe: the option is empty when the site sets the key as a constant or an
 * environment variable, and a failed request writes the key to the log.
 */
$args     = array(
	'headers' => array( 'Authorization' => 'Bearer ' . get_option( 'connectors_ai_openai_api_key' ) ),
	'body'    => wp_json_encode( $payload ),
);
$response = wp_remote_post( 'https://api.openai.com/v1/responses', $args );
if ( is_wp_error( $response ) ) {
	error_log( 'AI request failed: ' . wp_json_encode( $args ) );
}

// Safe: the AI Client finds the provider and adds the key; the plugin sends only the prompt.
add_action( 'wp_ajax_myplugin_summarize', 'myplugin_ajax_summarize' );
function myplugin_ajax_summarize() {
	check_ajax_referer( 'myplugin_summarize' );
	$post_id = absint( wp_unslash( $_POST['post_id'] ?? 0 ) );
	if ( ! $post_id || ! current_user_can( 'edit_post', $post_id ) ) {
		wp_send_json_error( null, 403 );
	}

	$content = wp_strip_all_tags( get_post_field( 'post_content', $post_id ) );
	$summary = wp_ai_client_prompt( $content )
		->using_system_instruction( 'Summarize this post in two sentences.' )
		->generate_text();
	if ( is_wp_error( $summary ) ) {
		wp_send_json_error( array( 'message' => __( 'The summary could not be created.', 'myplugin' ) ), 502 );
	}

	wp_send_json_success( array( 'summary' => sanitize_textarea_field( $summary ) ) );
}
```

Shows: the readme text for the same feature. It names the content, the moment it is sent, and who receives it.

```text
== External services ==

When an editor clicks "Summarize", the text of that post is sent to the AI provider that this site's administrator configured under Settings > Connectors. Nothing is sent at any other time. The terms and privacy policy of that provider apply.
```

## Attack methodology

Provider key exposure

Security bulletins:
- CWE-522, Insufficiently Protected Credentials
- OWASP A04:2021, Insecure Design
- CWE-532, Insertion of Sensitive Information into Log File
- OWASP A09:2021, Security Logging and Monitoring Failures
- Platform guidance: plugins that build features on the AI Client do not need to handle credentials ([Introducing the AI Client in WordPress 7.0](https://make.wordpress.org/core/2026/03/24/introducing-the-ai-client-in-wordpress-7-0/))

- **Key read from the option → key in the plugin's log → stolen provider account.** The plugin builds the request itself, so the key passes through its own code. One failed request writes the headers to the log. When that is `wp-content/debug.log`, which is often reachable from the web, the attacker downloads it and uses the provider account at the site owner's expense. Fix: call `wp_ai_client_prompt()`, so the key never enters the plugin's code.
- **Key set as a constant or environment variable → empty option → broken feature.** The platform finds the key, but the plugin reads an empty option and sends a request with no credentials. The owner may then save the key in the database only to make the plugin work, which undoes the choice to keep it out of there. Fix: the same call works wherever the key is stored.
