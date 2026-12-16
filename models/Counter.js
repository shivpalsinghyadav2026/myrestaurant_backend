const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  key: { type: String, required: true, unique: true },
  seq: { type: Number, default: 1000 },
});

schema.statics.nextCode = async function (key, prefix, session) {
  const query = this.findOneAndUpdate(
    { key },
    { $inc: { seq: 1 }, $setOnInsert: { key } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  if (session) query.session(session);
  const counter = await query;
  return `${prefix}-${counter.seq}`;
};

module.exports = mongoose.model('Counter', schema);
