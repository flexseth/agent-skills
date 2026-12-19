# Welcome when no sites are found

Show this text when `find_wp_sites.mjs` finds no sites and none of the contexts from `wp_context.mjs list` is selectable. In Codex, write `$wp-context` wherever it says `/wp-context`.

> Welcome to WordPress Agent Skills! These skills need a WordPress site to work on, and I couldn't find one on this computer.
>
> New to WordPress? Studio is the easiest way to create a local site: https://wordpress.studio
>
> Already have a site? Give me the path to its folder.
>
> Once you have a site:
> - `/wp-context` finds your local sites and asks which one to use
> - `/wp-context site=<name>` or `/wp-context path=<folder>` goes straight to one
> - `/wp-context show` tells you which site is current, `/wp-context clear` unsets it, and `/wp-context forget <name>` removes a saved one
>
> You can also ask in plain words, such as "switch to my demo site".
