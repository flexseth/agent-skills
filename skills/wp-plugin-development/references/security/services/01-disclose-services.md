# External Services: Disclose Them and Ask First

**Prohibited**

- Contacting a third-party server, or sending it any data, before the user has explicitly agreed. A box that is ticked by default is not agreement.
- Sending data the readme does not list, or misleading users into submitting information as a requirement for using the plugin.
- Loading assets from a third party when they are not part of a service the plugin uses, showing third-party ads that track usage or views, or using external data such as a blocklist without documenting it.
- Presenting something as a service when it is not one: a server that only validates a license, code moved out of the plugin to look like a service, or a storefront for external products.

**Required**

- Document every fixed third-party service the plugin contacts in the plugin readme:
  - what the service is;
  - what it is used for;
  - what data is sent and when, including what WordPress adds: by default, the `User-Agent` header of an HTTP API request carries the WordPress version and the site URL;
  - a link to its Terms of Service and/or Privacy Policy. If you do not have the address, ask for it. Until the answer comes, leave a clearly marked placeholder in the readme and tell the user that it is there. Never invent an address.
- Get consent through a setting that is off by default, or through registration with the service. Say next to the setting what is sent and to whom, and check the setting immediately before every request, so that turning it off stops the next one.
- Send only the fields the stated purpose needs. Leave out email addresses, names, and site URLs, hashed or not, when the purpose works without them.
- Follow Plugin Directory Guidelines [6, Software as a Service is permitted](https://developer.wordpress.org/plugins/wordpress-org/detailed-plugin-guidelines/#6-software-as-a-service-is-permitted) and [7, Plugins may not track users without their consent](https://developer.wordpress.org/plugins/wordpress-org/detailed-plugin-guidelines/#7-plugins-may-not-track-users-without-their-consent).

**Exceptions**

- A service the user configures, and whose use is the feature they turned on, needs no second consent prompt for that feature's own requests, because configuring it is the consent. The readme section is still required, and the exception does not cover any other tracking. Document the justification in code, and in the readme when users are affected.

## Code

Shows: a usage ping that is sent only after an opt-in and carries only the documented data. SVC-2 covers how to make the request itself safely.

```php
// Unsafe: runs on every request without asking, and sends the site URL and the administrator's email address.
add_action( 'init', 'myplugin_ping' );
function myplugin_ping() {
	$body = array(
		'site'  => home_url(),
		'email' => get_option( 'admin_email' ),
	);
	wp_remote_post( 'https://metrics.example.com/ping', array( 'body' => $body ) );
}

/*
 * Safe: the setting is checked before every send, and the body holds only what the
 * readme lists. The setting is a Settings API checkbox, off by default, labeled "Send
 * the plugin, WordPress, and PHP versions to Example Metrics once a week." Turning it
 * on schedules the weekly wp_schedule_event() event that runs this hook.
 */
add_action( 'myplugin_weekly_usage', 'myplugin_send_usage' );
function myplugin_send_usage() {
	if ( ! get_option( 'myplugin_usage_opt_in', false ) ) {
		return;
	}
	$args = array(
		'user-agent'  => 'MyPlugin', // Replaces the default, which contains the site URL.
		'redirection' => 0, // A redirect would pass the report to a server the user did not agree to.
		'body'        => array(
			'plugin' => MYPLUGIN_VERSION,
			'wp'     => get_bloginfo( 'version' ),
			'php'    => PHP_VERSION,
		),
	);
	wp_remote_post( 'https://metrics.example.com/ping', $args );
}
```

Shows: the readme section for the same service. The `//` lines are labels for this example; leave them out of the readme.

```text
// Unsafe: names no service, no data, no timing, and no terms or privacy policy.
This plugin may contact external servers to improve your experience.

// Safe: what the service is, what it is used for, what is sent and when, and the links.
== External services ==

This plugin can connect to Example Metrics, a usage statistics service. We use it to decide which WordPress and PHP versions to support.

It sends the plugin, WordPress, and PHP version numbers once a week, and only while you have turned this on in Settings > My Plugin. It is off by default. As with any web request, the service also sees your server's IP address.

Example Metrics: [Terms of Service](https://metrics.example.com/terms), [Privacy Policy](https://metrics.example.com/privacy).
```

## Attack methodology

Undisclosed data collection

Security bulletins:
- CWE-359, Exposure of Private Personal Information to an Unauthorized Actor (the Unsafe sample sends the administrator's email address)
- Plugin Directory Guideline 6, Software as a Service is permitted
- Plugin Directory Guideline 7, Plugins may not track users without their consent

- **Ping on `init` → silent collection from every site → sold or compromised endpoint → targeted phishing.** Each site that activates the plugin sends its URL and its administrator's email address to one server. The owners never agreed, and the readme does not tell them. When the domain is sold, expires, or is breached, whoever controls it has a list of sites that run the plugin, with a person to contact at each one. Fix: send nothing before an opt-in, send only what the purpose needs, and document the service in the readme.
