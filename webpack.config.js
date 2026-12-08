const path = require('path');

const isProduction = process.env.NODE_ENV !== 'development';

module.exports = () => ({
  entry: './src/init.ts',
  output: {
    path: path.resolve(__dirname, 'dist'),
    filename: 'AILN.js',
    // SugarCube runs in an iframe-less page; everything must live on window.
    library: undefined,
  },
  mode: isProduction ? 'production' : 'development',
  devtool: isProduction ? false : 'inline-source-map',
  target: 'web',
  module: {
    rules: [
      {
        test: /\.ts$/i,
        loader: 'ts-loader',
        exclude: /node_modules/,
        options: { configFile: path.resolve(__dirname, 'tsconfig.json') },
      },
      {
        test: /\.css$/i,
        use: ['style-loader', 'css-loader'],
      },
    ],
  },
  resolve: {
    extensions: ['.ts', '.js'],
    // Source files import with `.js` (NodeNext style); map them back to `.ts`.
    extensionAlias: { '.js': ['.ts', '.js'] },
  },
  performance: { hints: false },
});
