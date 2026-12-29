# Exports, backups and recovery

## From the app
More > Import, export and sample data offers CSV files and a **Full backup (JSON)**. The backup holds private notes and employee records, so store it privately. It is a readable copy: **the app has no button to restore it.** Another manager's private tasks and the photos in Files are not included.

## Automatic backups (recommended after the Blaze upgrade)
```bash
gcloud firestore backups schedules create --project=swovel-hq --database='(default)' --recurrence=daily --retention=7d
```
Backup storage is billed separately and has no free allowance; for a database this small it should be pennies.

## Restoring
Google restores a backup into a **new** database, so the damaged one is not overwritten.
```bash
gcloud firestore backups list --project=swovel-hq
gcloud firestore databases restore --project=swovel-hq --source-backup=BACKUP_NAME --destination-database=restored
```
Check the restored copy before moving anything back. This procedure has not been rehearsed on the real project.

## Undoing smaller mistakes
- Archived products, suppliers and employees can be reactivated.
- A wrong count: correct it with Update amount. Both entries stay in history.
- A worksheet submitted by mistake: Reopen. The submitted version is kept.
- A bad website release: Firebase console > Hosting > Release history > Rollback. This does not roll back rules, functions or data.
