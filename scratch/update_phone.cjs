const fs = require('fs');
const path = require('path');

const rootDir = path.resolve(__dirname, '..');

const filesToUpdate = [
  'app/index.html',
  'app/public/llms-full.txt',
  'app/public/llms.txt',
  'app/src/chatbot-knowledge-base.ts',
  'app/src/components/ChatbotWidget.tsx',
  'app/src/pages/Quote.tsx',
  'app/src/sections/FAQEnhanced.tsx',
  'app/src/sections/Footer.tsx',
  'app/src/sections/Navbar.tsx',
  'app/src/sections/StickyMobileCTA.tsx',
  'server/src/knowledge/system_prompt.ts',
  'server/src/routes/chat.ts',
  'server/src/services/emailService.ts'
];

let updatedCount = 0;

for (const relPath of filesToUpdate) {
  const fullPath = path.join(rootDir, relPath);
  if (!fs.existsSync(fullPath)) continue;

  let content = fs.readFileSync(fullPath, 'utf8');
  const original = content;

  // URL / digits
  content = content.replace(/https:\/\/wa\.me\/19843789320/g, 'https://wa.me/13436002994');
  content = content.replace(/19843789320/g, '13436002994');

  // Formatted variations
  content = content.replace(/\+1 \(984\) 378-9320/g, '+1 (343) 600-2994');
  content = content.replace(/\+1 984 378-9320/g, '+1 343 600-2994');
  content = content.replace(/\+1-984-378-9320/g, '+1-343-600-2994');

  // Chatbot widget specific triggers
  if (relPath.includes('ChatbotWidget.tsx')) {
    content = content.replace(/'984'/g, "'343'");
    content = content.replace(/'378-9320'/g, "'600-2994'");
  }

  if (content !== original) {
    fs.writeFileSync(fullPath, content, 'utf8');
    console.log(`[UPDATED PHONE] ${relPath}`);
    updatedCount++;
  }
}

console.log(`\nPhone update complete. Updated ${updatedCount} files.`);
