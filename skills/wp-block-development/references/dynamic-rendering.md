# Dynamic blocks (server rendering)

Use this file when converting a block to dynamic, or debugging frontend output mismatch.

## Choose the mechanism

- Prefer `render` in `block.json` (dynamic render file).
- Alternative: pass `render_callback` when registering the block in PHP.

## Wrapper attributes

In PHP render output, always use:

- `get_block_wrapper_attributes()`

This preserves support-generated classes/styles.

## Practical checklist

- Ensure PHP file exists and is reachable from the block root.
- Ensure registration runs on every request (not only in admin).
- Keep `save()` empty or `null` for fully dynamic output, unless you intentionally save fallback markup or the block has inner blocks.

## Dynamic blocks with inner blocks

Inner blocks are stored in the parent block's saved markup. If `save()` returns `null`, they are never written to the post, and everything the user nested is lost when they save. A dynamic block with inner blocks must save them:

```js
import { InnerBlocks } from '@wordpress/block-editor';

export default function save() {
	return <InnerBlocks.Content />;
}
```

In `render.php`, print them with `$content`, which holds the inner blocks' rendered HTML:

```php
<?php
/**
 * Renders the block on the frontend.
 *
 * @var array    $attributes Block attributes.
 * @var string   $content    Rendered inner blocks.
 * @var WP_Block $block      Block instance.
 */
?>
<div <?php echo get_block_wrapper_attributes(); ?>>
	<?php echo $content; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- Inner blocks rendered by WordPress. ?>
</div>
```

Don't escape `$content`. WordPress has already rendered it, and Core's own container blocks print it as is. `esc_html()` would show the markup as text, and `wp_kses_post()` removes forms, inputs, iframes and SVG, which nested blocks such as Search, Embed and Social Icons output. Escape your own attributes and data as usual.

Source: https://developer.wordpress.org/block-editor/how-to-guides/block-tutorial/creating-dynamic-blocks/

