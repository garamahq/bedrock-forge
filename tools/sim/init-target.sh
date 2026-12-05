#!/bin/bash
set -euo pipefail

# 1. SSH Authorized Keys & Configuration
if [ -f /ssh-key/id_ed25519.pub ]; then
  mkdir -p /root/.ssh
  cp /ssh-key/id_ed25519.pub /root/.ssh/authorized_keys
  chmod 600 /root/.ssh/authorized_keys
fi

mkdir -p /etc/ssh/sshd_config.d
cat > /etc/ssh/sshd_config.d/sim.conf <<'EOF'
PermitRootLogin prohibit-password
PubkeyAuthentication yes
PasswordAuthentication no
StrictModes no
EOF

# 2. CyberPanel version simulation for detection tests
mkdir -p /usr/local/CyberCP
echo "2.3.4" > /usr/local/CyberCP/version.txt

# 3. Configure MariaDB
mkdir -p /var/lib/mysql /run/mysqld
chown -R mysql:mysql /var/lib/mysql /run/mysqld
if [ ! -d /var/lib/mysql/mysql ]; then
  mariadb-install-db --user=mysql --datadir=/var/lib/mysql >/dev/null
fi

if [ -f /etc/my.cnf.d/mariadb-server.cnf ]; then
  sed -i 's/^skip-networking/# skip-networking/' /etc/my.cnf.d/mariadb-server.cnf || true
fi

mariadbd --user=mysql --datadir=/var/lib/mysql --socket=/run/mysqld/mysqld.sock --bind-address=0.0.0.0 --port=3306 --skip-networking=0 &
for i in $(seq 1 30); do
  if mariadb-admin --socket=/run/mysqld/mysqld.sock ping >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

mariadb --socket=/run/mysqld/mysqld.sock <<'SQL'
CREATE DATABASE IF NOT EXISTS wp_prod;
CREATE DATABASE IF NOT EXISTS wp_stage;
CREATE DATABASE IF NOT EXISTS wp_bedrock;
CREATE USER IF NOT EXISTS 'forge_wp'@'localhost' IDENTIFIED BY 'WpPass123!';
CREATE USER IF NOT EXISTS 'forge_wp'@'127.0.0.1' IDENTIFIED BY 'WpPass123!';
CREATE USER IF NOT EXISTS 'forge_wp'@'%' IDENTIFIED BY 'WpPass123!';
GRANT ALL PRIVILEGES ON wp_prod.* TO 'forge_wp'@'localhost';
GRANT ALL PRIVILEGES ON wp_prod.* TO 'forge_wp'@'127.0.0.1';
GRANT ALL PRIVILEGES ON wp_prod.* TO 'forge_wp'@'%';
GRANT ALL PRIVILEGES ON wp_stage.* TO 'forge_wp'@'localhost';
GRANT ALL PRIVILEGES ON wp_stage.* TO 'forge_wp'@'127.0.0.1';
GRANT ALL PRIVILEGES ON wp_stage.* TO 'forge_wp'@'%';
GRANT ALL PRIVILEGES ON wp_bedrock.* TO 'forge_wp'@'localhost';
GRANT ALL PRIVILEGES ON wp_bedrock.* TO 'forge_wp'@'127.0.0.1';
GRANT ALL PRIVILEGES ON wp_bedrock.* TO 'forge_wp'@'%';
FLUSH PRIVILEGES;
SQL

seed_wp_db() {
  local db="$1"
  local url="$2"
  local marker="$3"
  mariadb --socket=/run/mysqld/mysqld.sock "$db" <<SQL
CREATE TABLE IF NOT EXISTS wp_options (
  option_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  option_name VARCHAR(191) NOT NULL UNIQUE,
  option_value LONGTEXT NOT NULL,
  autoload VARCHAR(20) NOT NULL DEFAULT 'yes'
);
CREATE TABLE IF NOT EXISTS wp_users (
  ID BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_login VARCHAR(60) NOT NULL DEFAULT '',
  user_pass VARCHAR(255) NOT NULL DEFAULT '',
  user_nicename VARCHAR(50) NOT NULL DEFAULT '',
  user_email VARCHAR(100) NOT NULL DEFAULT '',
  user_registered DATETIME NOT NULL DEFAULT '2026-01-01 00:00:00',
  display_name VARCHAR(250) NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS wp_usermeta (
  umeta_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL DEFAULT 0,
  meta_key VARCHAR(255) NULL,
  meta_value LONGTEXT NULL
);
CREATE TABLE IF NOT EXISTS wp_posts (
  ID BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  post_title TEXT NOT NULL,
  post_content LONGTEXT NOT NULL,
  post_excerpt TEXT NOT NULL,
  post_status VARCHAR(20) NOT NULL DEFAULT 'publish',
  post_type VARCHAR(20) NOT NULL DEFAULT 'post'
);
CREATE TABLE IF NOT EXISTS wp_postmeta (
  meta_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  post_id BIGINT UNSIGNED NOT NULL DEFAULT 0,
  meta_key VARCHAR(255) NULL,
  meta_value LONGTEXT NULL
);
CREATE TABLE IF NOT EXISTS wp_comments (
  comment_ID BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  comment_author_url VARCHAR(200) NOT NULL DEFAULT '',
  comment_content TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS wp_commentmeta (
  meta_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  comment_id BIGINT UNSIGNED NOT NULL DEFAULT 0,
  meta_key VARCHAR(255) NULL,
  meta_value LONGTEXT NULL
);
CREATE TABLE IF NOT EXISTS wp_termmeta (
  meta_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  term_id BIGINT UNSIGNED NOT NULL DEFAULT 0,
  meta_key VARCHAR(255) NULL,
  meta_value LONGTEXT NULL
);
CREATE TABLE IF NOT EXISTS wp_links (
  link_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  link_url VARCHAR(255) NOT NULL DEFAULT '',
  link_image VARCHAR(255) NOT NULL DEFAULT '',
  link_rss VARCHAR(255) NOT NULL DEFAULT ''
);
TRUNCATE TABLE wp_options;
TRUNCATE TABLE wp_users;
TRUNCATE TABLE wp_usermeta;
TRUNCATE TABLE wp_posts;
INSERT INTO wp_options (option_name, option_value, autoload) VALUES
  ('siteurl', '${url}', 'yes'),
  ('home', '${url}', 'yes'),
  ('blogname', 'Bedrock Forge Simulation ${marker}', 'yes'),
  ('theme_mods_sim', 'a:2:{s:4:"logo";s:${#url}:"${url}";s:5:"label";s:${#marker}:"${marker}";}', 'yes');
INSERT INTO wp_users (ID, user_login, user_email, user_registered, display_name) VALUES
  (1, 'wpadmin', 'wpadmin@sim.local', '2026-01-01 00:00:00', 'WP Admin ${marker}');
INSERT INTO wp_usermeta (user_id, meta_key, meta_value) VALUES
  (1, 'wp_capabilities', 'a:1:{s:13:"administrator";b:1;}');
INSERT INTO wp_posts (post_title, post_content, post_excerpt) VALUES
  ('Hello ${marker}', '<p>Visit ${url}/sample</p>', 'Excerpt ${marker}');
SQL
}

seed_wp_site_files() {
  local root="$1"
  local db="$2"
  local url="$3"
  local marker="$4"
  mkdir -p "${root}/wp-includes" "${root}/wp-content/plugins/sample-guard" "${root}/wp-content/themes/forge-theme" "${root}/wp-content/uploads" "${root}/wp-content/bin"

  cat > "${root}/wp-includes/version.php" <<'PHP'
<?php
/**
 * The WordPress version string.
 */
global $wp_version;
$wp_version = '6.7.1';
$wp_db_version = 58975;
PHP

  cat > "${root}/wp-config.php" <<PHP
<?php
define( 'DB_NAME', '${db}' );
define( 'DB_USER', 'forge_wp' );
define( 'DB_PASSWORD', 'WpPass123!' );
define( 'DB_HOST', '127.0.0.1' );
\$table_prefix = 'wp_';
PHP

  cat > "${root}/index.php" <<PHP
<?php
header('Content-Type: text/html; charset=utf-8');
echo "<!doctype html><html><head><title>Forge Sim ${marker}</title></head><body><h1>Forge Simulation ${marker}</h1><p>Site active at ${url}</p></body></html>";
PHP

  cat > "${root}/wp-content/plugins/sample-guard/sample-guard.php" <<'PHP'
<?php
/*
Plugin Name: Sample Guard
Plugin URI: https://example.test
Description: Sample plugin for Bedrock Forge simulation and plugin scan verification.
Version: 1.4.2
Author: Forge QA
*/
PHP

  cat > "${root}/wp-content/themes/forge-theme/style.css" <<CSS
/*
Theme Name: Forge Theme
Theme URI: https://example.test
Author: Forge QA
Description: Sample theme for simulation and theme scan verification.
Version: 2.1.0
*/
.banner { background: url("${url}/asset.png"); }
CSS

  cat > "${root}/wp-content/bin/tool.sh" <<'SH'
#!/bin/sh
echo "exec-ok"
SH
  chmod +x "${root}/wp-content/bin/tool.sh"
}

seed_wp_db wp_prod "http://127.0.0.1:58080" "PROD"
seed_wp_db wp_stage "http://127.0.0.1:58081" "STAGE"
seed_wp_db wp_bedrock "http://127.0.0.1:58082" "BEDROCK"

seed_wp_site_files /var/www/prod wp_prod "http://127.0.0.1:58080" "PROD"
seed_wp_site_files /var/www/stage wp_stage "http://127.0.0.1:58081" "STAGE"

# 4. Roots Bedrock WordPress structure
mkdir -p /var/www/bedrock/web/wp/wp-includes /var/www/bedrock/web/app/plugins/bedrock-sample /var/www/bedrock/web/app/themes/bedrock-theme /var/www/bedrock/web/app/uploads
cat > /var/www/bedrock/composer.json <<'JSON'
{
  "name": "roots/bedrock",
  "type": "project",
  "require": {
    "php": ">=8.1",
    "roots/wordpress": "6.7.1",
    "wpackagist-plugin/safe-svg": "^2.2"
  }
}
JSON
cat > /var/www/bedrock/.env <<'ENV'
DB_NAME='wp_bedrock'
DB_USER='forge_wp'
DB_PASSWORD='WpPass123!'
DB_HOST='127.0.0.1'
WP_ENV='staging'
WP_HOME='http://127.0.0.1:58082'
WP_SITEURL='http://127.0.0.1:58082/wp'
ENV
cp /var/www/prod/wp-includes/version.php /var/www/bedrock/web/wp/wp-includes/version.php
cp /var/www/prod/wp-content/plugins/sample-guard/sample-guard.php /var/www/bedrock/web/app/plugins/bedrock-sample/bedrock-sample.php
cp /var/www/prod/wp-content/themes/forge-theme/style.css /var/www/bedrock/web/app/themes/bedrock-theme/style.css
cat > /var/www/bedrock/web/index.php <<'PHP'
<?php
header('Content-Type: text/html; charset=utf-8');
echo "<!doctype html><html><head><title>Forge Bedrock Simulation</title></head><body><h1>Bedrock Simulation Site</h1><p>Running on port 82 (http://127.0.0.1:58082)</p></body></html>";
PHP

# 5. Configure php-fpm & nginx on port 80 (prod), 81 (stage), 82 (bedrock)
cat > /etc/nginx/http.d/default.conf <<'NGINX'
server {
    listen 80 default_server;
    root /var/www/prod;
    index index.php index.html;
    location / { try_files $uri $uri/ /index.php?$query_string; }
    location ~ \.php$ {
        fastcgi_pass 127.0.0.1:9000;
        fastcgi_index index.php;
        include fastcgi_params;
        fastcgi_param SCRIPT_FILENAME $document_root$fastcgi_script_name;
    }
}
server {
    listen 81;
    root /var/www/stage;
    index index.php index.html;
    location / { try_files $uri $uri/ /index.php?$query_string; }
    location ~ \.php$ {
        fastcgi_pass 127.0.0.1:9000;
        fastcgi_index index.php;
        include fastcgi_params;
        fastcgi_param SCRIPT_FILENAME $document_root$fastcgi_script_name;
    }
}
server {
    listen 82;
    root /var/www/bedrock/web;
    index index.php index.html;
    location / { try_files $uri $uri/ /index.php?$query_string; }
    location ~ \.php$ {
        fastcgi_pass 127.0.0.1:9000;
        fastcgi_index index.php;
        include fastcgi_params;
        fastcgi_param SCRIPT_FILENAME $document_root$fastcgi_script_name;
    }
}
NGINX

# 6. Start PHP-FPM, Nginx, and SSH daemon
php-fpm83 -F &
nginx
echo "=== Simulation Target Initialized Successfully ==="
exec /usr/sbin/sshd -D -e
