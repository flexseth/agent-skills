# Third-Party JavaScript library policy

Avoid at all cost the use of third-party libraries, unless explicitly specified or verified through fact-finding.

**Approval process:** when explicitly specified or determined to be necessary, suggest **only** vetted third party libraries. Do not implement before human vetting and approval of a third-party library.

A third-party library may go through the human review process following these steps:

1) The library is explicitly stated as a requirement
2) The library is determined to be functionally necessary through rigorous discovery
3) The library has been extensively vetted by the model and explicitly approved by a human-review gate
4) The library is not flagged for any reasons below 

- **unvetted:** complete the "vetting" process by searching the web for libraries by use case, verifing inbound links, well known contributors who are code owners of the library on GitHub, or popular packages by Fortune 500 companies. Search for recent vulnerability disclosures in each library before it may be approved, and strongly suggest against implementing any library with multiple recent vulnerability reportings.

Vetting may be done by analyzing inbound links to the library and considering the source that linked to the library's trustworthiness. When third-party libraries are required, include justification, documentation, and verification of need (e.g. why can't we do this with Core.) Documentation should be provided in user-facing README files, source code, extensibility reference and user guides.

- **supported by Core:** it must be verified that the library's functionality _cannot be done_ with Core.

- **package burden:** flag cumbersome packages that meet slim requirements, lack suitable documentation, are not modular, or otherwise outweigh the cost of building the feature with React. Do not import large modules from third-party libraries when the dependency will outweigh the cost, incur maintainability demands, or for EOL packages. The library should be fundamental enough that is it a major part of your project to pass this quality check. If all of these checks pass, the library may be suggested back to the user if not specified in the requirements.

- **overreach:** extract out and integrate only the needed parts (modules or scripts) of a package; don't use entire packages unless it reaches vast scopes of the product's design. View the source of a module, compare other options, and suggest custom React code for smaller, one-off designs.

- **license:** if the block will be distributed on WordPress.org, every bundled library must be GPL-compatible. Otherwise, flag any library whose license isn't GPL-compatible and ask the user before using it.

- **disclosure:** review privacy policies, DRM, EULAs and other legal documents as part of your fact-finding mission.

- **portability:** design using industry standards, so the functionality can be ported for any reason.

Upstream reference:

- https://developer.wordpress.org/plugins/wordpress-org/detailed-plugin-guidelines/
- `skills/wp-plugin-directory-guidelines/references/gpl-compliance.md`
