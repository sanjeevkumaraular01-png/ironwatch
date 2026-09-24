#!/usr/bin/env node
/**
 * Webyne IronWatch Setup Script
 * Run: node scripts/setup.js
 */

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const colors = {
  reset: '\x1b[0m',
  bright: '\x1b[1m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  red: '\x1b[31m',
  blue: '\x1b[34m',
  cyan: '\x1b[36m',
};

function log(msg, color = 'reset') {
  console.log(`${colors[color]}${msg}${colors.reset}`);
}

function run(cmd, options = {}) {
  log(`  → ${cmd}`, 'cyan');
  try {
    execSync(cmd, { stdio: 'inherit', ...options });
  } catch (err) {
    log(`  ✗ Failed: ${err.message}`, 'red');
    if (!options.allowFail) process.exit(1);
  }
}

function generateSecret(length = 64) {
  return crypto.randomBytes(length).toString('hex');
}

async function setup() {
  log('\n╔═══════════════════════════════════════╗', 'blue');
  log('║   Webyne IronWatch Setup                      ║', 'blue');
  log('╚═══════════════════════════════════════╝\n', 'blue');

  // Step 1: Create .env from example
  log('📋 Step 1: Creating environment configuration...', 'bright');
  const envExample = path.join(__dirname, '..', '.env.example');
  const envFile = path.join(__dirname, '..', '.env');

  if (!fs.existsSync(envFile)) {
    let envContent = fs.readFileSync(envExample, 'utf8');

    // Generate strong secrets
    envContent = envContent.replace(
      'your-super-secret-jwt-key-change-in-production-minimum-32-chars',
      generateSecret(32),
    );
    envContent = envContent.replace(
      'your-super-secret-refresh-key-change-in-production-minimum-32-chars',
      generateSecret(32),
    );
    envContent = envContent.replace(
      '0000000000000000000000000000000000000000000000000000000000000000',
      generateSecret(32),
    );
    envContent = envContent.replace(
      'your-session-secret-change-in-production',
      generateSecret(24),
    );

    fs.writeFileSync(envFile, envContent);
    log('  ✓ .env created with generated secrets', 'green');
  } else {
    log('  → .env already exists, skipping', 'yellow');
  }

  // Step 2: Create backend .env
  const backendEnvExample = path.join(__dirname, '..', 'apps', 'backend', '.env.example');
  const backendEnv = path.join(__dirname, '..', 'apps', 'backend', '.env');
  if (!fs.existsSync(backendEnv) && fs.existsSync(backendEnvExample)) {
    fs.copyFileSync(backendEnvExample, backendEnv);
  } else if (!fs.existsSync(backendEnv)) {
    fs.copyFileSync(envFile, backendEnv);
  }

  // Step 3: Install dependencies
  log('\n📦 Step 2: Installing dependencies...', 'bright');
  run('npm install');
  log('  ✓ Dependencies installed', 'green');

  // Step 4: Generate Prisma client
  log('\n🗄️  Step 3: Generating Prisma client...', 'bright');
  run('npm run db:generate');
  log('  ✓ Prisma client generated', 'green');

  // Step 5: Create directories
  log('\n📁 Step 4: Creating required directories...', 'bright');
  const dirs = [
    'apps/backend/uploads',
    'apps/backend/logs',
    'infrastructure/docker/data',
  ];
  dirs.forEach((dir) => {
    const fullPath = path.join(__dirname, '..', dir);
    if (!fs.existsSync(fullPath)) {
      fs.mkdirSync(fullPath, { recursive: true });
      log(`  ✓ Created ${dir}`, 'green');
    }
  });

  // Step 6: Print next steps
  log('\n✅ Setup complete!\n', 'green');
  log('Next steps:', 'bright');
  log('  1. Start infrastructure: npm run docker:dev', 'cyan');
  log('  2. Run migrations:       npm run db:migrate', 'cyan');
  log('  3. Seed database:        npm run db:seed', 'cyan');
  log('  4. Start development:    npm run dev', 'cyan');
  log('\nAccess:', 'bright');
  log('  Frontend:   http://localhost:3000', 'cyan');
  log('  Backend:    http://localhost:4000', 'cyan');
  log('  Swagger:    http://localhost:4000/docs', 'cyan');
  log('  pgAdmin:    http://localhost:5050', 'cyan');
  log('\nDefault credentials:', 'bright');
  log('  Email:    admin@nexusbmc.local', 'cyan');
  log('  Password: Admin@NexusBMC2024!', 'cyan');
  log('');
}

setup().catch((err) => {
  log(`\n✗ Setup failed: ${err.message}`, 'red');
  process.exit(1);
});
