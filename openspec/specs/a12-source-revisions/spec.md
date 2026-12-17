# a12-source-revisions Specification

## Purpose
保留 A12 原清单、切园设计与原始证据，独立校验历史源码及经复核的新版本。仅接受指定的会话测试桩、验证器接入和老师端常规锁变更，拒绝其他漂移。

## Requirements

### Requirement: Immutable capture and reviewed source revisions
The validator SHALL retain the original A12 manifest, verify original source hashes and independently pin current inputs.

#### Scenario: Exact harness addition
- **WHEN** the HTTP harness adds only the approved fixed session version stub
- **THEN** both historical and current digests must match and additional edits fail

#### Scenario: Teacher lock update
- **WHEN** teacher page metadata changes
- **THEN** the historical lock must remain intact and the current full lock hash and kindergarten switch entry must match their reviewed values

#### Scenario: Other source
- **WHEN** a source without a reviewed revision changes
- **THEN** the original digest check must fail
