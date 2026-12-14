require('dotenv').config();
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const SuperAdmin = require('./models/SuperAdmin');

(async () => {
  const { MONGO_URI, SUPERADMIN_USERNAME, SUPERADMIN_PASSWORD } = process.env;
  if (!SUPERADMIN_USERNAME || !SUPERADMIN_PASSWORD) {
    console.log('Add SUPERADMIN_USERNAME and SUPERADMIN_PASSWORD to .env first.');
    process.exit(1);
  }
  await mongoose.connect(MONGO_URI);
  const username = SUPERADMIN_USERNAME.toLowerCase().trim();
  if (await SuperAdmin.exists({ username })) {
    console.log(`Superadmin "${username}" already exists. Nothing changed.`);
  } else {
    await SuperAdmin.create({ name: 'Super Admin', username, password: await bcrypt.hash(SUPERADMIN_PASSWORD, 10) });
    console.log(`Superadmin "${username}" created.`);
  }
  await mongoose.disconnect();
})();