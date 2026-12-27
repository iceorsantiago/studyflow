const fs = require('node:fs');
const path = require('node:path');
const { FusesPlugin } = require('@electron-forge/plugin-fuses');
const { FuseV1Options, FuseVersion } = require('@electron/fuses');
const icon = path.join(__dirname, 'assets', 'icon');

module.exports = {
  packagerConfig: {
    name: 'StudyFlow',
    executableName: 'studyflow',
    icon,
    // Windows file properties of studyflow.exe (Electron's defaults say "Copyright (C) 2015 GitHub, Inc.")
    appCopyright: 'Copyright (c) 2026 iceorsantiago',
    win32metadata: { CompanyName: 'iceorsantiago', ProductName: 'StudyFlow', FileDescription: 'StudyFlow' },
    asar: true,
    // Keep personal material, scratch output, tests and repo internals out of the package.
    ignore: [
      /^\/\.git/,
      /^\/\.env/,
      /^\/(output|tmp|syllabus|out|test)(\/|$)/,
      /^\/assets\/(options|options-sheet\.png|gen-options\.cjs|make-icons\.cjs|make-brand\.cjs|screenshots)/,
      // build and lint configuration, packaging templates and docs are not part of the app
      /^\/(\.prettierrc\.json|\.prettierignore|eslint\.config\.js|forge\.config\.js)$/,
      /^\/(packaging|docs)(\/|$)/,
      /^\/StudyFlow-Complete-User-Guide\.pdf$/,
      /^\/[^/]+\.(sh|md)$/,
      // personal setup files and QA material never ship
      /^\/(profiles|qa-evidence|\.wip|vendor|scripts|\.github)(\/|$)/,
      // Claude Code settings and agent worktrees (full checkouts with their own node_modules and build output)
      /^\/\.claude(\/|$)/,
      /^\/(FIX_PROMPT\.json|QA_AUDIT\.md)$/
    ]
  },
  // Electron fuses, flipped in the packaged binary: no running it as plain Node, no NODE_OPTIONS or --inspect,
  // cookies encrypted, and the app is only loaded from its (integrity-checked where supported) app.asar.
  plugins: [
    new FusesPlugin({
      version: FuseVersion.V1,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableCookieEncryption]: true,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true
    })
  ],
  hooks: {
    // The AppImage maker needs the pinned type2 runtime on disk (downloaded once and checksum-verified, into out/).
    preMake: async () => {
      if (process.platform !== 'linux') return;
      const run = require('node:child_process').spawnSync('bash', [path.join(__dirname, 'scripts', 'fetch-appimage-runtime.sh')], { stdio: 'inherit' });
      if (run.status !== 0) throw new Error('Could not fetch the AppImage runtime (scripts/fetch-appimage-runtime.sh)');
    },
    // The Electron download leaves many files world-writable (0666/0777). Remove group/other write before any
    // maker packs them, so an installed copy cannot be modified by other local users. Keeps setuid bits as they are.
    postPackage: async (_config, result) => {
      const strip = (p) => {
        const st = fs.lstatSync(p);
        if (st.isSymbolicLink()) return;
        if (st.isDirectory()) for (const name of fs.readdirSync(p)) strip(path.join(p, name));
        fs.chmodSync(p, st.mode & ~0o022 & 0o7777);
      };
      if (process.platform !== 'win32') for (const dir of result.outputPaths) strip(dir);
    }
  },
  // Makers per platform. Windows makers need a Windows host (or Wine + Mono); .deb needs dpkg and fakeroot; AppImage needs mksquashfs.
  // None of them needs administrator rights to run; Squirrel installs per user.
  makers: [
    { name: '@electron-forge/maker-zip', platforms: ['linux', 'win32'] },
    {
      name: '@electron-forge/maker-squirrel',
      platforms: ['win32'],
      // name + exe decide the Squirrel AppUserModelID (com.squirrel.StudyFlow.studyflow, set in main.cjs) and the per-user
      // install folder %LOCALAPPDATA%\StudyFlow. Install/uninstall events are handled in src/main/squirrel.cjs; uninstall
      // deletes %LOCALAPPDATA%\StudyFlow with everything in it, so user data lives elsewhere: %APPDATA%\studyflow and
      // %LOCALAPPDATA%\studyflow-data (not %LOCALAPPDATA%\studyflow, which is the same folder: Windows ignores case).
      // nuspecTemplate: the stock template without squirrel.exe in the app folder. Squirrel 2.0.1 keeps that file open
      // during the uninstall, which then leaves it and often studyflow.exe behind (see the template's comment).
      // title and description: Setup.exe's ProductName and FileDescription and the shortcut tooltip come from the package
      // description, which would otherwise be the long package.json sentence.
      config: { name: 'StudyFlow', title: 'StudyFlow', description: 'StudyFlow', exe: 'studyflow.exe', setupExe: 'StudyFlow-Setup.exe', setupIcon: path.join(__dirname, 'assets', 'icon.ico'), noMsi: true, nuspecTemplate: path.join(__dirname, 'packaging', 'squirrel.nuspectemplate') }
    },
    {
      name: '@electron-forge/maker-deb',
      platforms: ['linux'],
      config: {
        options: {
          name: 'studyflow',
          productName: 'StudyFlow',
          bin: 'studyflow',
          genericName: 'Study planner',
          categories: ['Education', 'Office'],
          icon: path.join(__dirname, 'assets', 'icon.png'),
          description: 'Private, local-first study and time tracker',
          productDescription:
            'StudyFlow tracks study time, timetable, deadlines, grades and goals on this computer. ' +
            'A spoken or typed note about your day becomes records you review before they are saved. ' +
            'Data stays in ~/.local/share/studyflow; cloud AI is used only after you turn it on.',
          maintainer: 'iceorsantiago <icepurpsanti@outlook.com>',
          homepage: 'https://github.com/iceorsantiago/studyflow',
          section: 'education',
          // The app sets its window class to "studyflow" (main.cjs); the default template uses productName ("StudyFlow").
          desktopTemplate: path.join(__dirname, 'packaging', 'studyflow.desktop')
        }
      }
    },
    {
      // Community maker (Forge has no official AppImage maker), pinned exactly in package.json. It plugs into this
      // config, so fuses, asar and the ignore list apply unchanged. The type2 runtime is pinned and checksum-verified
      // by scripts/fetch-appimage-runtime.sh, which the preMake hook runs on Linux. Needs mksquashfs (squashfs-tools).
      // Same binary name and app ID as the .deb, so the data folders (~/.local/share/studyflow) are shared.
      name: '@reforged/maker-appimage',
      platforms: ['linux'],
      config: {
        options: {
          name: 'studyflow',
          bin: 'studyflow',
          productName: 'StudyFlow',
          genericName: 'Study planner',
          categories: ['Education', 'Office'],
          icon: path.join(__dirname, 'assets', 'icon.png'),
          desktopFile: path.join(__dirname, 'packaging', 'studyflow.desktop'),
          runtime: path.join(__dirname, 'out', 'appimage-runtime', 'runtime-x86_64')
        }
      }
    }
  ]
};
