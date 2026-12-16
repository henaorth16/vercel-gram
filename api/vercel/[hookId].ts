import handler from '../vercel.js';

export const config = {
  api: {
    bodyParser: false,
  },
};

export default handler;
