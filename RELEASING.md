# Releasing

How to release a new version of Callie.

We cut releases from a release branch, one for each minor version, such as `release/0.1`. The release candidates, the release commit, and the tag live there, so main never holds a release version. We land changes on main first and cherry-pick them onto the release branch.

`bartleby release` prints the git commands for each step, including the ones for the release branch. Bartleby doesn't run them for you.

## Before the first release

To publish when you push a version tag, the project needs `.github/workflows/publish.yml`. If it doesn't have the file, add it, along with issue and pull request templates:

```sh
bartleby add github
```

npm can't trust a workflow until the package exists, so we publish the first version to npm by hand. `bartleby release` prints the command. Pushing the tag still starts the workflow, and its npm job fails for that version.

For 0.1.0 only, take out the text that says Callie isn't on npm. Do it after you set the version, and commit it with the release:

```sh
git apply first-release.patch
git rm --quiet first-release.patch
git add --update
```

## After the first release

Before the next release, set up trusted publishing and approval for npm. [Set up publishing to npm and PyPI](https://github.com/codesue/bartleby/blob/main/docs/publishing.md#set-up-npm) has the steps.

## Check by hand

The tests can't use a real phone, Safari, or a screen reader. [The ten-minute check](docs/checklist.md) covers those.

## List what changed

On main, list what changed since the last version under Unreleased in `CHANGELOG.md`.

Write one line for each change people will notice, and fold small fixes into the change they belong to. You can start with a sentence or two that sum up the release. The release notes keep the whole section, and drafts about the release start with that summary.

## Optional: Test a release candidate

On main, set the first candidate's version and write its release notes:

```sh
bartleby release 0.1.0-rc.0
```

Replace `0.1.0-rc.0` with the candidate's version. `bartleby release` leaves what's under Unreleased where it is, and says in the release notes that this is a candidate. Run the commands it prints: they start the release branch, commit, and push it.

To try the npm package, pack it into a new directory next to the project and install it there, so the version you use day to day stays as it is:

```sh
mkdir -p ../candidate-npm
npm pack --pack-destination ../candidate-npm
cd ../candidate-npm
npm init -y
npm install ./*.tgz
```

`npm init -y` gives the directory its own `package.json`, so npm installs the candidate there and not in a project above it. Try the candidate, such as with `npx`, then delete the directory.

To fix what you find, fix it on main, then cherry-pick the fix onto the release branch and set the next candidate's version:

```sh
git switch release/0.1
git cherry-pick COMMIT
bartleby release 0.1.0-rc.1
```

Replace `COMMIT` with the fix's commit on main. Then run the commands `bartleby release` prints.

## Set the version

```sh
bartleby release
```

Run `bartleby release` on the release branch, or on main if you didn't test a candidate. It asks which version to release and sets it in the project's files. In `CHANGELOG.md`, it moves what's under Unreleased into a section for the release. It writes the release notes to `.bartleby/drafts/`, and saves the steps it prints next to them, in `next-steps.md`.

## Commit, tag, and publish

The release notes say `npm install -g`, but Callie goes in a site's folder. Take out the `-g`:

```sh
perl -pi -e 's/npm install -g /npm install /' .bartleby/drafts/*/release-notes.md
```

Check the release notes, then run the commands `bartleby release` printed: commit, tag, push, publish, and create the GitHub release. The GitHub release comes last, so the version is published before its notes are. If you started on main, the commands start the release branch first. If a workflow in `.github/workflows/` publishes the release, `bartleby release` says so, and also prints the commands to publish by hand, for when the workflow can't.

## Bring the release into main

Main needs the release's changelog section, but not its version. Run the last commands `bartleby release` printed: they switch to main, take the release commit without committing it, keep main's version files, and set the next dev version, such as 0.2.0-dev.0. Then run the commands it prints for the dev version, which commit the changelog section with it.

If git reports a conflict in a version file, such as `package.json`, keep going: the `git restore` command resolves it.

Before you commit, check `CHANGELOG.md`, even if it doesn't conflict. If main gained entries meanwhile, git can put them under the release. Keep main's new entries under Unreleased and the release's section below them, holding only what the release shipped.

## Optional: Announce the release

Draft a microblog post and a newsletter:

```sh
bartleby draft microblog release --release-version VERSION
bartleby draft newsletter release --release-version VERSION
```

For a blog post, such as a launch post:

```sh
bartleby draft post release --release-version VERSION
```

Replace `VERSION` with the version you released, such as `0.1.0`. Finish the drafts, then post and send them yourself.

## Release a patch

For a fix to 0.1, such as 0.1.1, fix the bug on main, with its changelog entry under Unreleased. Then pick the fix onto the release branch:

```sh
git switch release/0.1
git cherry-pick COMMIT
```

Replace `COMMIT` with the fix's commit on main. If `CHANGELOG.md` conflicts, keep only the fix's entry under Unreleased.

Then release 0.1.1 from [Set the version](#set-the-version), and bring it into main. For a patch, main keeps its dev version, so `bartleby release` prints the commit instead of setting the next dev version.

## Republish the page

If the Pages workflow publishes the project's page, pushing a version tag publishes it. To publish a page fix between releases, cherry-pick it onto the release branch, then run the Pages workflow from the Actions tab and choose the release branch. Don't run it from main: main's page would show the next dev version.

Before the first time, in the repository's Settings, under Environments, open github-pages and add a branch rule for `release/*`. To add it from the command line instead, see [Set up GitHub Pages with the gh CLI](https://github.com/codesue/bartleby/blob/main/docs/github-pages.md).
