/**
 * SACONE Owner key: make a new one (the old one stops working), show whether one is set, or
 * remove it. Run on the server PC:
 *   npm run owner-key            new key (printed once — keep it private)
 *   npm run owner-key -- status  is a key set, and its last 4 characters
 *   npm run owner-key -- off     remove the key (SACONE Owner cannot be opened)
 *   npm run owner-key -- open    SACONE Owner opens with no sign-in (its own books only)
 *   npm run owner-key -- closed  SACONE Owner needs the key again
 */
import { runMigrations } from '../database/setup.js';
import { closeDatabase, getDatabase } from '../database/connection.js';
import { createOwnerKey, ownerKeyStatus, ownerOpenAccess, removeOwnerKey, setOwnerOpenAccess } from '../services/owner-key.js';

const cmd = (process.argv[2] || 'new').toLowerCase();
runMigrations(getDatabase(), { quiet: true }); // owner_access table (main database)

if (cmd === 'status') {
  const s = ownerKeyStatus();
  console.log(s.set ? `Owner key is set (ends with ${s.endsWith}, made ${s.createdAt}).` : 'No owner key is set.');
  console.log(ownerOpenAccess() ? 'Open access is ON: SACONE Owner opens with no sign-in.' : 'Open access is off.');
} else if (cmd === 'open') {
  setOwnerOpenAccess(true);
  console.log('Open access ON: SACONE Owner opens with no sign-in for anyone who reaches it (its own books only; the ERP still needs a login).');
} else if (cmd === 'closed') {
  setOwnerOpenAccess(false);
  console.log('Open access off: SACONE Owner needs the owner key again.');
} else if (cmd === 'off') {
  console.log(removeOwnerKey() ? 'Owner key removed. SACONE Owner cannot be opened until you make a new one.' : 'No owner key was set.');
} else {
  const key = createOwnerKey();
  console.log('\nNew SACONE Owner key (shown only now — keep it private; the old key no longer works):\n');
  console.log(`   ${key}\n`);
  console.log('Open SACONE Owner and enter this key.\n');
}
closeDatabase();
