module.exports = (err, req, res, next) => { // eslint-disable-line no-unused-vars
  let message = err.message || 'Something went wrong';
  if (err.code === 11000) message = 'Already exists';
  if (err.name === 'CastError') message = 'Invalid id';
  if (err.name === 'ValidationError') message = Object.values(err.errors).map((e) => e.message).join(', ');
  res.status(err.status || 400).json({ message });
};