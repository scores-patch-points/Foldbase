// storage-services.mjs: the storage a person can rent or run, and what each needs typed. Every account is the person's own, with their own keys: there is no Foldbase app, client id or account at any of them, and nothing here is ours
// to look after. What goes there is locked first (bulk-places.mjs takes nothing else), so the one who runs it can read none of it.
//   fields   [name, words, example, type]
//   place(c) what bulk-places.mjs is given: { kind, config }
//   setup(c, origin) commands to make it ready, with a key that opens that one place only, or words; `origin` is this page's own address, which the service has to let in (CORS)
// The addresses were asked on 1 Jan 2027 and each answered as an S3 service, except Cloudflare's, which has a name only once an account exists. No account was used: none has been tried with a real key.
const BUCKET = ['bucket', 'Bucket name', 'my-foldbase'], KEY = ['accessKey', 'Key ID'], SECRET = ['secretKey', 'Secret key', '', 'password'];
const region = (example) => ['region', 'Region', example];
const safe = (v, or) => (/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(String(v || '')) ? String(v) : or);   // regex-ok: a name fit for a command line; anything else stays a blank to fill in
const part = (v, what) => { const s = String(v || '').trim(); if (!/^[A-Za-z0-9-]+$/.test(s)) throw new Error(`Check the ${what}.`); return s; };   // regex-ok: one label of a host name
const headers = ['Authorization', 'Content-Type', 'x-amz-content-sha256', 'x-amz-date'], METHODS = ['GET', 'PUT', 'DELETE'];
const rule = (origin) => ({ AllowedOrigins: [origin], AllowedMethods: METHODS, AllowedHeaders: ['*'], MaxAgeSeconds: 3600 });
const letIn = (origin) => JSON.stringify({ CORSRules: [rule(origin)] });
/** any S3 service, by the command line Amazon gives away */
const s3Setup = (endpoint) => (c, origin) => { const b = safe(c.bucket, 'BUCKET'); let e = 'ENDPOINT'; try { e = endpoint(c); } catch { /* not typed yet */ } return `aws s3api create-bucket --endpoint-url ${e} --bucket ${b}\naws s3api put-bucket-cors --endpoint-url ${e} --bucket ${b} --cors-configuration '${letIn(origin)}'`; };
const s3 = (id, name, example, host, more = {}) => {
  const endpoint = (c) => `https://${host(part(c.region, 'region'))}`;
  return { id, name, kind: 's3', fields: [region(example), BUCKET, KEY, SECRET], place: (c) => ({ kind: 's3', config: { kind: 's3', endpoint: endpoint(c), region: part(c.region, 'region'), bucket: c.bucket, accessKey: c.accessKey, secretKey: c.secretKey } }), setup: s3Setup(endpoint), ...more };
};
const r2 = (c) => `https://${part(c.account, 'account ID')}.r2.cloudflarestorage.com`;

const aws = (c, origin) => {
  const b = safe(c.bucket, 'BUCKET'), r = safe(c.region, 'REGION'), u = `foldbase-${b}`;
  const policy = { Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: ['s3:GetObject', 's3:PutObject', 's3:DeleteObject'], Resource: `arn:aws:s3:::${b}/foldbase-big/*` }, { Effect: 'Allow', Action: 's3:ListBucket', Resource: `arn:aws:s3:::${b}` }] };
  return [`aws s3api create-bucket --bucket ${b} --region ${r}${r === 'us-east-1' ? '' : ` --create-bucket-configuration LocationConstraint=${r}`}`,
    `aws s3api put-bucket-cors --bucket ${b} --cors-configuration '${letIn(origin)}'`, `aws iam create-user --user-name ${u}`,
    `aws iam put-user-policy --user-name ${u} --policy-name foldbase --policy-document '${JSON.stringify(policy)}'`, `aws iam create-access-key --user-name ${u}`].join('\n');
};
const google = (c, origin) => {
  const b = safe(c.bucket, 'BUCKET'), who = 'foldbase@PROJECT.iam.gserviceaccount.com';
  return [`gcloud storage buckets create gs://${b} --uniform-bucket-level-access`, `echo '${JSON.stringify([{ origin: [origin], method: METHODS, responseHeader: headers, maxAgeSeconds: 3600 }])}' > cors.json`, `gcloud storage buckets update gs://${b} --cors-file=cors.json`,
    'gcloud iam service-accounts create foldbase', `gcloud storage buckets add-iam-policy-binding gs://${b} --member=serviceAccount:${who} --role=roles/storage.objectAdmin`, `gcloud storage hmac create ${who}`].join('\n');
};
const azure = (c, origin) => ['az storage container create --account-name ACCOUNT --name foldbase --auth-mode login',
  `az storage cors add --account-name ACCOUNT --services b --methods GET PUT DELETE OPTIONS --origins ${origin} --allowed-headers '*' --exposed-headers '*' --max-age 3600`,
  'echo "https://ACCOUNT.blob.core.windows.net/foldbase?$(az storage container generate-sas --account-name ACCOUNT --name foldbase --permissions racwdl --expiry 2029-01-01 --https-only -o tsv)"'].join('\n');
const rclone = (c, origin) => `rclone config\nrclone serve webdav REMOTE:foldbase --addr 127.0.0.1:8855 --user ${safe(c.user, 'foldbase')} --pass PASSWORD --allow-origin ${origin}`;
const dav = (c) => ({ kind: 'webdav', config: { url: c.url, user: c.user, password: c.password } });

export const SERVICES = Object.freeze([
  s3('aws', 'AWS S3', 'eu-central-1', (r) => `s3.${r}.amazonaws.com`, { setup: aws }),
  { id: 'r2', name: 'Cloudflare R2', kind: 's3', fields: [['account', 'Account ID'], BUCKET, KEY, SECRET], place: (c) => ({ kind: 's3', config: { kind: 's3', endpoint: r2(c), region: 'auto', bucket: c.bucket, accessKey: c.accessKey, secretKey: c.secretKey } }), setup: s3Setup(r2) },
  { id: 'google', name: 'Google Cloud Storage', kind: 's3', fields: [BUCKET, ['accessKey', 'HMAC access ID'], ['secretKey', 'HMAC secret', '', 'password']], place: (c) => ({ kind: 's3', config: { kind: 's3', endpoint: 'https://storage.googleapis.com', region: 'auto', bucket: c.bucket, accessKey: c.accessKey, secretKey: c.secretKey } }), setup: google },
  { id: 'azure', name: 'Azure Blob Storage', kind: 'azure', fields: [['link', 'SAS link of the container', 'https://…?sp=…&sig=…', 'password']], place: (c) => ({ kind: 'azure', config: { kind: 'azure', link: c.link } }), setup: azure },
  s3('b2', 'Backblaze B2', 'us-west-004', (r) => `s3.${r}.backblazeb2.com`),
  s3('wasabi', 'Wasabi', 'eu-central-1', (r) => `s3.${r}.wasabisys.com`),
  s3('hetzner', 'Hetzner', 'fsn1', (r) => `${r}.your-objectstorage.com`),
  s3('digitalocean', 'DigitalOcean Spaces', 'nyc3', (r) => `${r}.digitaloceanspaces.com`),
  s3('scaleway', 'Scaleway', 'fr-par', (r) => `s3.${r}.scw.cloud`),
  s3('ovh', 'OVHcloud', 'gra', (r) => `s3.${r}.io.cloud.ovh.net`),
  s3('linode', 'Akamai (Linode)', 'us-east-1', (r) => `${r}.linodeobjects.com`),
  s3('vultr', 'Vultr', 'ewr1', (r) => `${r}.vultrobjects.com`),
  s3('exoscale', 'Exoscale', 'ch-gva-2', (r) => `sos-${r}.exo.io`),
  s3('ibm', 'IBM Cloud', 'eu-de', (r) => `s3.${r}.cloud-object-storage.appdomain.cloud`),
  { id: 's3', name: 'Any other S3', note: 'MinIO, Garage, Ceph, Storj…', kind: 's3', fields: [['endpoint', 'Address', 'https://s3.example.com', 'url'], region('us-east-1'), BUCKET, KEY, SECRET], place: (c) => ({ kind: 's3', config: { kind: 's3', endpoint: c.endpoint, region: c.region, bucket: c.bucket, accessKey: c.accessKey, secretKey: c.secretKey } }), setup: s3Setup((c) => new URL(c.endpoint).origin) },
  { id: 'dropbox', name: 'Dropbox', note: 'With your own app', kind: 'dropbox', fields: null },
  { id: 'webdav', name: 'Nextcloud or NAS', note: 'WebDAV', kind: 'webdav', fields: [['url', 'Address of the folder', 'https://…/remote.php/dav/files/me/', 'url'], ['user', 'User name'], ['password', 'App password', '', 'password']], place: dav },
  { id: 'rclone', name: 'Anything else', note: 'OneDrive, SFTP, Box, pCloud… through rclone, on this computer', kind: 'webdav', fields: [['url', 'Address', 'http://127.0.0.1:8855/', 'url'], ['user', 'User name', 'foldbase'], ['password', 'Password', '', 'password']], place: dav, setup: rclone, help: 'https://rclone.org/downloads/' },
]);
export const service = (id) => SERVICES.find((s) => s.id === id) || null;
/** what a failure most likely means: a browser says no more than "failed" when a service does not let this page in */
export const whyNot = (e) => (e instanceof TypeError ? 'No answer. Check the address, and that it lets this page in (Set it up).' : String(e && e.message || e));
