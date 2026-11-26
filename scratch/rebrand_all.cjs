const fs = require('fs');
const path = require('path');

const rootDir = path.resolve(__dirname, '..');

const filesToUpdate = [
  'app/src/components/ChatbotWidget.tsx',
  'app/src/sections/Comparison.tsx',
  'app/src/sections/CTABanner.tsx',
  'app/src/sections/Hero.tsx',
  'app/src/sections/WhyChoose.tsx',
  'app/src/sections/ComprehensiveExplained.tsx',
  'app/src/sections/Footer.tsx',
  'app/src/sections/Navbar.tsx',
  'app/src/pages/admin/Login.tsx',
  'app/src/pages/admin/Dashboard.tsx',
  'app/src/chatbot-knowledge-base.ts',
  'app/src/index.css',
  'app/index.html',
  'app/public/llms.txt',
  'app/public/llms-full.txt',
  'app/public/robots.txt',
  'app/public/sitemap.xml',
  'server/src/services/emailService.ts',
  'server/src/services/imapService.ts',
  'server/src/knowledge/system_prompt.ts',
  'server/src/routes/chat.ts',
  'server/src/routes/quote.ts',
  'server/src/index.ts',
  'server/src/db/client.ts',
  'server/package.json',
  'server/.env.example',
  'server/.env'
];

let updatedCount = 0;

for (const relPath of filesToUpdate) {
  const fullPath = path.join(rootDir, relPath);
  if (!fs.existsSync(fullPath)) continue;

  let content = fs.readFileSync(fullPath, 'utf8');
  const original = content;

  // 1. Email replacements
  content = content.replace(/contact@polarguardbrokerage\.ca/g, 'contact@polarshieldbrokerage.ca');
  content = content.replace(/support@polarguard\.ca/g, 'contact@polarshieldbrokerage.ca');
  content = content.replace(/support@PolarShield\.ca/g, 'contact@polarshieldbrokerage.ca');
  content = content.replace(/admin@polarguard\.ca/g, 'admin@polarshieldbrokerage.ca');
  content = content.replace(/admin@polarguardinsurance\.com/g, 'admin@polarshieldbrokerage.ca');
  content = content.replace(/contact@polarguardinsurance\.com/g, 'contact@polarshieldbrokerage.ca');

  // 2. Domain replacements
  content = content.replace(/https:\/\/polarguardbrokerage\.ca/g, 'https://polarshieldbrokerage.ca');
  content = content.replace(/polarguardbrokerage\.ca/g, 'polarshieldbrokerage.ca');
  content = content.replace(/polarguard\.ca\/quote/g, 'polarshieldbrokerage.ca/quote');

  // 3. Brand name replacements
  content = content.replace(/PolarGuard Insurance/g, 'PolarShield Insurance');
  content = content.replace(/PolarGuard Auto Insurance/g, 'PolarShield Auto Insurance');
  content = content.replace(/PolarGuard Brokerage/g, 'PolarShield Brokerage');
  content = content.replace(/POLARGUARD/g, 'POLARSHIELD');
  content = content.replace(/PolarGuard/g, 'PolarShield');
  content = content.replace(/polarguard-server/g, 'polarshield-server');
  content = content.replace(/why-polarguard/g, 'why-polarshield');

  if (content !== original) {
    fs.writeFileSync(fullPath, content, 'utf8');
    console.log(`[UPDATED] ${relPath}`);
    updatedCount++;
  }
}

console.log(`\nRebranding complete. Updated ${updatedCount} files.`);
