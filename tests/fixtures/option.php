<?php
// Safe: the request can only pick from a fixed map, and each entry names the sanitizer for its type.
check_admin_referer( 'myplugin_update_setting' );
$options = array(
	'color' => array(
		'option'   => 'myplugin_color',
		'sanitize' => 'sanitize_hex_color',
	),
	'title' => array(
		'option'   => 'myplugin_title',
		'sanitize' => 'sanitize_text_field',
	),
);
$key = sanitize_key( wp_unslash( $_POST['setting'] ?? '' ) );
if ( ! isset( $options[ $key ] ) ) {
	wp_die( esc_html__( 'Invalid request.', 'myplugin' ), '', array( 'response' => 400 ) );
}
if ( ! current_user_can( 'manage_options' ) ) {
	wp_die( esc_html__( 'Operation not allowed.', 'myplugin' ), '', array( 'response' => 403 ) );
}
$value = wp_unslash( $_POST['value'] ?? '' );
if ( ! is_string( $value ) ) {
	wp_die( esc_html__( 'Invalid request.', 'myplugin' ), '', array( 'response' => 400 ) );
}
$value = call_user_func( $options[ $key ]['sanitize'], $value );
// sanitize_hex_color() returns null for an invalid color. An empty value clears the setting.
if ( null === $value ) {
	wp_die( esc_html__( 'Invalid request.', 'myplugin' ), '', array( 'response' => 400 ) );
}
update_option( $options[ $key ]['option'], $value );
