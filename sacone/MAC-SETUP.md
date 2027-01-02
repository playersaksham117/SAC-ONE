# SACONE development on a MacBook

The shop PC stays the live server. The Mac gets the code and its own sample data, so nothing
done on the Mac can change real bills, stock or customers.

## 1. Install the tools

Open **Terminal** and run these one at a time.

```bash
xcode-select --install
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
```

When Homebrew finishes it prints two or three "Next steps" lines. Run those, then:

```bash
brew install git gh node@24 watchman
brew link --force --overwrite node@24
brew install --cask visual-studio-code google-chrome claude
```

## 2. Get the code

```bash
gh auth login
git config --global user.name "Your Name"
git config --global user.email "the email on your GitHub account"
mkdir -p ~/Developer && cd ~/Developer
gh repo clone playersaksham117/SAC-ONE
cd SAC-ONE/sacone
```

## 3. Start everything

```bash
./start-mac.sh
```

The first run installs all the apps and makes a sample database. Later runs only start the apps.

| App | Address |
|-----|---------|
| ERP | http://localhost:3000 |
| Owner | http://localhost:3001 |
| SAC-POS web | http://localhost:3002 |
| API | http://localhost:4000 |

The first sign-in email and password are in `sacone-api/.env` on the Mac. The ERP asks for a new
password straight away. For the Owner app, make a key with `npm run owner-key --prefix sacone-api`.

## 4. Phone apps

- **Your own phone:** in a second Terminal run `npm run dev:pos` and scan the QR code with Expo Go.
- **iPhone simulator:** install Xcode from the App Store, open it once, then run
  `npm run ios --prefix sac-pos`.
- **Android emulator:** `brew install --cask android-studio zulu@17`, open Android Studio once to
  install the Android SDK, then run `npm run android --prefix sac-pos`.
- **Release APKs:** GitHub builds and signs them after a push to `main`. The Mac needs no signing key.

## Do not copy from the shop PC

- `sacone-api/.env`: it can write to the cloud database. `start-mac.sh` refuses to start with it.
- `sacone-api/data/`: real customers, bills and balances.
- The signing key folder. Keep one offline backup of it, but not in the code folder or on GitHub.

## What differs from Windows

- Use `./start-mac.sh` in place of `start-all.bat`.
- Direct receipt printing and the cash drawer work only when the API runs on Windows. Printing from
  the browser works on the Mac.
- Pushing to `main` does not update the shop by itself. The shop PC has to pull the change.

## Daily work

```bash
git pull
git switch -c my-change
# edit, then test:
npm test --prefix sacone-api
npm test --prefix sac-pos
git push -u origin my-change
```
