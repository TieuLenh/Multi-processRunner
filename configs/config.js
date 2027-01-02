try {
    const dotenv = require('dotenv');
    dotenv.config({
        override: false,
        quiet: true,
    });
} catch (err) {
    if (!(err.code === 'MODULE_NOT_FOUND' && err.message.includes('dotenv'))) {
        throw err
    } 
}

const NODE_ENV = process.env.NODE_ENV || 'production';

module.exports = {
    NODE_ENV
}