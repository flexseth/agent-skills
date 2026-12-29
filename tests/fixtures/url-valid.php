<?php
// Safe: browser/admin POST handler.
check_admin_referer( 'myplugin_save_link' );
if ( ! current_user_can( 'manage_options' ) ) {
	wp_die( esc_html__( 'Operation not allowed.', 'myplugin' ), '', array( 'response' => 403 ) );
}

// Reject a non-string value before URL sanitation.
$raw_link = wp_unslash( $_POST['link'] ?? '' );
if ( ! is_string( $raw_link ) ) {
	wp_die( esc_html__( 'Enter a valid URL.', 'myplugin' ), '', array( 'response' => 400 ) );
}
$link = esc_url_raw( $raw_link, array( 'http', 'https' ) );
if ( '' === $link ) {
	wp_die( esc_html__( 'Enter a valid URL.', 'myplugin' ), '', array( 'response' => 400 ) );
}
update_option( 'myplugin_link', $link );
