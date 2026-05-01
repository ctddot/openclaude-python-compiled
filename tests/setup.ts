// Set test environment variables before any module loads
process.env['GEMINI_API_KEY'] = 'test-api-key';
process.env['GEMINI_MODEL'] = 'gemini-2.0-flash';
process.env['VAULT_PATH'] = '/tmp/test-vault';
process.env['DRY_RUN'] = 'true';
process.env['VERBOSE'] = 'false';
