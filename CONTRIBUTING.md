# Contributing to Rocketfly III

Bug reports and suggestions are welcome. Please use synthetic examples and redact tokens, financial account details and other private information when opening a public issue.

## Development

Rocketfly III uses Java 21, Spring Boot, a static JavaScript frontend, a local H2 profiles database and Docker distribution. Use the Maven wrapper from the repository root (`./mvnw verify` or `mvnw.cmd verify` on Windows).

## Branches and pull requests

Start a feature, bug or remediation branch from dev. Open a PR into dev with the matching work label, release:snapshot and one version label. Release through a PR from dev into main with release:production.
