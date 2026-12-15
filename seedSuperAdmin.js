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
  await SuperAdmin.init();
  const username = SUPERADMIN_USERNAME.toLowerCase().trim();
  const count = await SuperAdmin.countDocuments();
  if (count > 1) {
    console.error('Multiple superadmin accounts exist. Remove extras before seeding.');
    await mongoose.disconnect();
    process.exit(1);
  }

  const existing = await SuperAdmin.findOne();
  if (existing) {
    await SuperAdmin.collection.updateOne(
      { _id: existing._id },
      { $set: { singleton: 'only' } }
    );
    console.log(`Superadmin "${existing.username}" already exists. Nothing changed.`);
  } else {
    await SuperAdmin.create({ name: 'Super Admin', username, password: await bcrypt.hash(SUPERADMIN_PASSWORD, 10) });
    console.log(`Superadmin "${username}" created.`);
  }
  await mongoose.disconnect();
})();