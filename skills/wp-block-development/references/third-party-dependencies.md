# Third-Party JavaScript library policy

Avoid third-party libraries.

**Approval process:** do not install a third-party library until the user approves it. A library named in the request is not approval.

Before suggesting a library, complete these steps in order:

1. Confirm that WordPress core packages can't meet the need.
2. Compare the cost of a small custom implementation.
3. Check the library's license (see **license** below), release history, security advisories and size. Advise against any library with several recent vulnerabilities.
4. Present the findings and wait for the user's approval.

When a library is approved, document why it was needed and why Core couldn't do it, in the README, the source code and any user guides.

- **supported by Core:** it must be verified that the library's functionality _cannot be done_ with Core.

- **package burden:** flag cumbersome packages that meet slim requirements, lack suitable documentation, are not modular, or otherwise outweigh the cost of building the feature with React. Do not import large modules from third-party libraries when the dependency will outweigh the cost, incur maintainability demands, or for EOL packages. The library should be fundamental enough that is it a major part of your project to pass this quality check. If all of these checks pass, the library may be suggested back to the user if not specified in the requirements.

- **overreach:** extract out and integrate only the needed parts (modules or scripts) of a package; don't use entire packages unless it reaches vast scopes of the product's design. View the source of a module, compare other options, and suggest custom React code for smaller, one-off designs.

- **license:** if the block will be distributed on WordPress.org, every bundled library must be GPL-compatible. Otherwise, flag any library whose license isn't GPL-compatible and ask the user before using it.

- **disclosure:** review privacy policies, DRM, EULAs and other legal documents as part of your fact-finding mission.

- **portability:** design using industry standards, so the functionality can be ported for any reason.

Upstream reference:

- https://developer.wordpress.org/plugins/wordpress-org/detailed-plugin-guidelines/
- `skills/wp-plugin-directory-guidelines/references/gpl-compliance.md`
