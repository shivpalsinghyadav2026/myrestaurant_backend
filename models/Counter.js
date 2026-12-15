const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  key: { type: String, required: true, unique: true },
  seq: { type: Number, default: 1000 },
});

schema.statics.nextCode = async function (key, prefix) {
  const counter = await this.findOneAndUpdate(
    { key },
    { $inc: { seq: 1 }, $setOnInsert: { key } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  return `${prefix}-${counter.seq}`;
};

module.exports = mongoose.model('Counter', schema);
