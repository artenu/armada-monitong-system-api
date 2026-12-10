@echo off
rem Dipanggil Windows Task Scheduler (mingguan): pindahkan berkas unggahan yatim ke karantina.
rem Log: backups\cleanup-uploads.log. Jalankan SETELAH backup harian, agar berkas sudah tercermin di backup.
cd /d "%~dp0.."
if not exist backups mkdir backups
node scripts\cleanup-uploads.mjs --apply >> backups\cleanup-uploads.log 2>&1
