# External Services: Outbound Requests

**Prohibited**

- Passing a URL from input or settings to `wp_remote_get()`, `wp_remote_post()`, `wp_remote_head()`, or `wp_remote_request()`. They request any host the server can reach, including its private network.
- Returning the raw response of a user-supplied URL to the requester.
- Disabling TLS verification (`'sslverify' => false`, or `false` from the `https_ssl_verify` filter) in shipped code.

**Required**

- When a URL comes from input or settings, use the safe form of the function: `wp_safe_remote_get()`, `wp_safe_remote_post()`, `wp_safe_remote_head()`, or `wp_safe_remote_request()`. They accept only http and https, and reject local and private-network hosts in the URL and in each redirect. Before WordPress 7.0.3 they let link-local and shared addresses (169.254.0.0/16 and 100.64.0.0/10) through, which some cloud metadata services use.
- Let the request decide as little of the URL as possible, and keep TLS verification on in every case. In order of preference:
  1. A fixed service: build the URL from a constant host, and encode the values the request supplies.
  2. A known set of services: request listed hosts over HTTPS only. Before the request, check that the scheme is `https` and that the host is on a fixed allowlist of exact names, including any `www.` form in use. Turn redirects off, because one can leave the list. When a listed host redirects to another listed host, as short links do, make both checks on the address in the `Location` header, then request that address.
  3. Any URL the user supplies, only when the feature cannot work otherwise: check a nonce and a capability, refuse the host when its lookup fails or any of its IPv4 addresses is private, loopback, link-local, or shared (the safe functions check only one address), limit time and size, parse the response, and return only the fields the feature needs.
- Treat option 3 as reduced risk, not as safe. The checks look at IPv4 addresses only, so a host that also has an IPv6 record can still lead to an internal IPv6 address. The HTTP client also looks the host up again, so DNS rebinding, or a host with several A records whose answers change, can still lead to an address that was not checked.

**Exceptions:** None.

## Code

Shows: an AJAX link preview that fetches any URL, then the three safe forms in order of preference.

```php
// Unsafe: any logged-in user reaches any host, any certificate is accepted, and the raw body is returned.
$response = wp_remote_get( $_POST['url'], array( 'sslverify' => false ) );
echo wp_remote_retrieve_body( $response );
wp_die();

// Safe: (1) a fixed service. The host is a constant, the caller supplies only an encoded value, and redirects are off, so the service cannot send the request on to another address.
function myplugin_search( $term ) {
	return wp_remote_get( add_query_arg( 'q', rawurlencode( $term ), 'https://api.example.com/v1/search' ), array( 'redirection' => 0 ) );
}

// Safe: (2) known services. Only a listed host is contacted, only over HTTPS, and a redirect cannot leave the list.
function myplugin_get_feed( $url ) {
	$allowed = array( 'feeds.example.com', 'news.example.org' );
	$scheme  = strtolower( (string) wp_parse_url( $url, PHP_URL_SCHEME ) ); // Schemes and host names are not case-sensitive.
	$host    = strtolower( (string) wp_parse_url( $url, PHP_URL_HOST ) );
	if ( 'https' !== $scheme || ! in_array( $host, $allowed, true ) ) {
		return new WP_Error( 'myplugin_host', __( 'This service is not supported.', 'myplugin' ) );
	}
	return wp_safe_remote_get( $url, array( 'redirection' => 0 ) );
}

// Safe: (3) any URL, reduced risk only. The IPv4 ranges named below are rejected, and only the page title is returned.
add_action( 'wp_ajax_myplugin_preview', 'myplugin_preview' );
function myplugin_preview() {
	check_ajax_referer( 'myplugin_preview' );
	if ( ! current_user_can( 'edit_posts' ) ) {
		wp_send_json_error( null, 403 );
	}

	// Refuse a host with no IPv4 address, or with any private, loopback, link-local (169.254.0.0/16), or shared (100.64.0.0/10) one. The two PHP flags do not cover the shared range.
	$url = isset( $_POST['url'] ) && is_string( $_POST['url'] ) ? esc_url_raw( wp_unslash( $_POST['url'] ), array( 'http', 'https' ) ) : '';
	$ips = gethostbynamel( (string) wp_parse_url( $url, PHP_URL_HOST ) );
	if ( ! $ips ) {
		wp_send_json_error( null, 400 );
	}
	foreach ( $ips as $ip ) {
		if ( ! filter_var( $ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE ) || ip2long( '100.64.0.0' ) === ( ip2long( $ip ) & ip2long( '255.192.0.0' ) ) ) {
			wp_send_json_error( null, 400 );
		}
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

- **Preview URL → request from inside the network → cloud credentials.** A subscriber submits `http://169.254.169.254/latest/meta-data/iam/security-credentials/`, or the address of an internal admin service. The attacker cannot reach either one, but the server can, and the handler prints the reply. Where the metadata service answers plain GET requests, that reply leads to temporary keys for the cloud account. Fix: a constant host or a host allowlist. If the feature needs any URL, refuse a host with any internal address, use `wp_safe_remote_get()`, and return only parsed fields.
- **Verification off → intercepted request → forged reply.** Anyone on the network path can present their own certificate, read the API key the plugin sends, and change the reply it acts on. Fix: leave `sslverify` at its default, `true`.
