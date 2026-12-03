import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  output: 'standalone',
  // node:sqlite is a Node builtin and externalised automatically; exceljs is not.
  serverExternalPackages: ['exceljs'],
}

export default nextConfig
