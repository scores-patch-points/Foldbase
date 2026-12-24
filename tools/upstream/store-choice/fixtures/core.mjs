// resolves the pristine browser store's `./core.mjs` import (it only needs PharosError) to the vendored core, so the fixture can stay byte-identical to upstream's file
export * from '../../../../app/vendor/pharos/core.mjs';
