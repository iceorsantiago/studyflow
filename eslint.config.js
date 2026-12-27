const js = require('@eslint/js');
const globals = require('globals');

module.exports = [
  { ignores: ['node_modules/', 'out/', 'dist/', 'tmp/', 'vendor/', 'assets/', 'src/renderer/vendor/**', '.claude/'] },
  js.configs.recommended,
  {
    files: ['**/*.cjs', '**/*.js'],
    languageOptions: { sourceType: 'commonjs', ecmaVersion: 2023, globals: { ...globals.node } },
    rules: { 'no-unused-vars': ['warn', { args: 'none' }], 'no-empty': ['warn', { allowEmptyCatch: true }] }
  },
  {
    files: ['**/*.mjs'],
    languageOptions: { sourceType: 'module', ecmaVersion: 2023, globals: { ...globals.node, ...globals.browser } },
    rules: { 'no-empty': ['warn', { allowEmptyCatch: true }], 'no-unused-vars': ['warn', { args: 'none' }] }
  },
  {
    // Renderer scripts share globals across files (loaded as plain <script>), so no-undef is not meaningful here.
    files: ['src/renderer/**/*.js'],
    languageOptions: { sourceType: 'script', globals: { ...globals.browser } },
    rules: { 'no-undef': 'off' }
  },
  {
    // Style-level findings in code owned elsewhere are reported, not blocking.
    rules: {
      'no-useless-escape': 'warn',
      'no-control-regex': 'warn',
      'no-irregular-whitespace': 'warn',
      'no-constant-condition': 'warn',
      'no-prototype-builtins': 'warn'
    }
  }
];
