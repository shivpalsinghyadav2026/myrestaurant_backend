module.exports = (err, req, res, next) => { // eslint-disable-line no-unused-vars
  let message = err.message || 'Something went wrong';
  let status = err.status || err.statusCode || 500;
  if (err.code === 11000) {
    message = 'Already exists';
    status = 409;
  }
  if (err.name === 'CastError') {
    message = 'Invalid id';
    status = 400;
  }
  if (err.name === 'ValidationError') {
    message = Object.values(err.errors).map((e) => e.message).join(', ');
    status = 400;
  }
  res.status(status).json({ message });
};