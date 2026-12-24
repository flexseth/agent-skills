# External Services: Outbound Requests

**Prohibited**

- Passing a URL from input or settings to `wp_remote_get()` or `wp_remote_post()`. They request any host the server can reach, including its private network.
- Returning the raw response of a user-supplied URL to the requester.
- Disabling TLS verification (`'sslverify' => false`, or `false` from the `https_ssl_verify` filter) in shipped code.

**Required**

- Use `wp_safe_remote_get()` / `wp_safe_remote_post()` when a URL comes from input or settings. They accept only http and https, and reject local and private-network hosts in the URL and in each redirect. Before WordPress 7.0.3 they let link-local and shared addresses (169.254.0.0/16 and 100.64.0.0/10) through, which some cloud metadata services use.
- Let the request decide as little of the URL as possible, and keep TLS verification on in every case. In order of preference:
  1. A fixed service: build the URL from a constant host, and encode the values the request supplies.
  2. A known set of services: before the request, check the host against a fixed allowlist of exact names, including any `www.` form in use, and turn redirects off, because one can leave the list. When a listed host redirects to another listed host, as short links do, check the host in the `Location` header against the same list, then request that address.
  3. Any URL the user supplies, only when the feature cannot work otherwise: check a nonce and a capability, reject internal addresses, limit time and size, parse the response, and return only the fields the feature needs.
- Treat option 3 as reduced risk, not as safe. The checks look at IPv4 addresses only, so a host that also has an IPv6 record can still lead to an internal IPv6 address. They cannot rule out DNS rebinding either.

**Exceptions:** None.

## Code

Shows: an AJAX link preview that fetches any URL, then the three safe forms in order of preference.

```php
// Unsafe: any logged-in user reaches any host, any certificate is accepted, and the raw body is returned.
$response = wp_remote_get( $_POST['url'], array( 'sslverify' => false ) );
echo wp_remote_retrieve_body( $response );
wp_die();

// Safe: (1) a fixed service. The host is a constant, and the caller supplies only an encoded value.
function myplugin_search( $term ) {
	return wp_remote_get( add_query_arg( 'q', rawurlencode( $term ), 'https://api.example.com/v1/search' ) );
}

// Safe: (2) known services. Only a listed host is contacted, and a redirect cannot leave the list.
function myplugin_get_feed( $url ) {
	$allowed = array( 'feeds.example.com', 'news.example.org' );
	if ( ! in_array( wp_parse_url( $url, PHP_URL_HOST ), $allowed, true ) ) {
		return new WP_Error( 'myplugin_host', __( 'This service is not supported.', 'myplugin' ) );
	}
	return wp_safe_remote_get( $url, array( 'redirection' => 0 ) );
}

// Safe: (3) any URL, reduced risk only. Internal IPv4 addresses are rejected, and only the page title is returned.
add_action( 'wp_ajax_myplugin_preview', 'myplugin_preview' );
function myplugin_preview() {
	check_ajax_referer( 'myplugin_preview' );
	if ( ! current_user_can( 'edit_posts' ) ) {
		wp_send_json_error( null, 403 );
	}

	// Reject internal IPv4 addresses, including the link-local ones that cloud metadata services use.
	$url = isset( $_POST['url'] ) && is_string( $_POST['url'] ) ? esc_url_raw( wp_unslash( $_POST['url'] ), array( 'http', 'https' ) ) : '';
	$ip  = gethostbyname( (string) wp_parse_url( $url, PHP_URL_HOST ) );
	if ( ! filter_var( $ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE ) ) {
		wp_send_json_error( null, 400 );
	}
	$response = wp_safe_remote_get(
		$url,
		array(
			'timeout'             => 5,
			'redirection'         => 0, // The check above covers only the first host.
			'limit_response_size' => 100 * KB_IN_BYTES,
		)
	);

	if (
		is_wp_error( $response )
		|| 200 !== wp_remote_retrieve_response_code( $response )
		|| ! preg_match( '#<title[^>]*>([^<]+)</title>#i', wp_remote_retrieve_body( $response ), $matches )
	) {
		wp_send_json_error( null, 400 );
	}
	wp_send_json_success( array( 'title' => sanitize_text_field( $matches[1] ) ) );
}
```

## Attack methodology

Server-side request forgery (SSRF)

Security bulletins:
- CWE-918, Server-Side Request Forgery
- OWASP A10:2021, Server-Side Request Forgery (SSRF)
- CWE-295, Improper Certificate Validation
- OWASP A07:2021, Identification and Authentication Failures

- **Preview URL → request from inside the network → cloud credentials.** A subscriber submits `http://169.254.169.254/latest/meta-data/iam/security-credentials/`, or the address of an internal admin service. The attacker cannot reach either one, but the server can, and the handler prints the reply. Where the metadata service answers plain GET requests, that reply leads to temporary keys for the cloud account. Fix: a constant host or a host allowlist. If the feature needs any URL, reject internal addresses, use `wp_safe_remote_get()`, and return only parsed fields.
- **Verification off → intercepted request → forged reply.** Anyone on the network path can present their own certificate, read the API key the plugin sends, and change the reply it acts on. Fix: leave `sslverify` at its default, `true`.
