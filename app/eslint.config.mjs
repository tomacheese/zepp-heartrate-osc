import book000 from '@book000/eslint-config'
import globals from 'globals'

export default [
  { ignores: ['dist/**'] },
  ...book000,
  {
    languageOptions: {
      globals: {
        ...globals.node,
        // Globals provided by the Zepp OS runtime
        App: 'readonly',
        AppService: 'readonly',
        AppSettingsPage: 'readonly',
        AppSideService: 'readonly',
        Button: 'readonly',
        Page: 'readonly',
        Text: 'readonly',
        TextInput: 'readonly',
        View: 'readonly',
      },
    },
    rules: {
      // Zepp OS components are object literals (Page({...})) that keep state on `this`
      'unicorn/no-this-outside-of-class': 'off',
    },
  },
  {
    // Test doubles that imitate the Zepp OS runtime
    files: ['test/**'],
    rules: {
      '@typescript-eslint/no-unused-expressions': 'off',
      'promise/param-names': 'off',
      'unicorn/no-computed-property-existence-check': 'off',
      'unicorn/no-return-array-push': 'off',
      'unicorn/prefer-else-if': 'off',
      'unicorn/prefer-event-target': 'off',
      'unicorn/prefer-simple-condition-first': 'off',
    },
  },
]
