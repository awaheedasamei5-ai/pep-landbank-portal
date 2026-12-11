# V2 deployment log

| Observed release | Git source | Vercel deployment | Verification |
| --- | --- | --- | --- |
| Company News mark-as-read retries, 11 December 2026 | [`b86894bd`](https://github.com/awaheedasamei5-ai/pep-landbank-portal/commit/b86894bdd96080cb9506c6b3cbcdf35b74cbd8b3) | `dpl_6Bxh5zj7vFVYkc1bGUi7U4hS3vKJ` | Observed on the [live alias](https://palmstead-v2-shell.vercel.app/). GitHub comparison confirms this contains the phone-search fix. The retry feature itself was outside this verification. |
| Ghana phone matching, 11 December 2026 | [`5dccc966`](https://github.com/awaheedasamei5-ai/pep-landbank-portal/commit/5dccc96601c6203ff916aabaca3b74abb50e5d23) | `dpl_861cBmmrPoJcGpd7VLiUswujhzsW` | Hosted and live synthetic browser journey passed. This is the preceding live deployment, so reverting to it would also remove the later Company News change. |
| `rebuild`, checked 11 December 2026 | `3588c56cb84456455536c14c95cfa87193557044` | GitHub release branch reference | GitHub reported 124 commits between this ref and the active release, all on the live side of the comparison. |

Current project deploy instructions identify `rebuild` as the branch that can trigger a production build. For a release, compare the actual production alias and source again immediately before applying any ref or alias change. Check the exact source against the candidate and keep the previous deployment ID. If a rollback is needed, verify active domains afterward and account separately for any database changes.

Sources: [Vercel Git deployments](https://vercel.com/docs/git), [Vercel promotion and rollback](https://vercel.com/docs/deployments/promoting-a-deployment), [GitHub protected branches](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches).
