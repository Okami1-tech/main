
import {
  Account,
  Asset,
  Keypair,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk'
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { checkContractMatch, lookupByVideoHash } from '../src/stellar-lookup.js'

const contractBytes = Uint8Array.from({ length: 32 }, (_, index) => index)
const contractId = StrKey.encodeContract(contractBytes)

const otherContractBytes = new Uint8Array(32).fill(0)
const otherContractId = StrKey.encodeContract(otherContractBytes)

const getAccountMock = vi.fn()

vi.mock('@stellar/stellar-sdk', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@stellar/stellar-sdk')>()
  return {
    ...actual,
    rpc: {
      ...actual.rpc,
      Server: vi.fn().mockImplementation(() => ({
        getAccount: getAccountMock,
      })),
    },
  }
})

function createEnvelope(operation: xdr.Operation): Uint8Array {
  const sourceKeypair = Keypair.random()
  const account = new Account(sourceKeypair.publicKey(), '0')

  const transaction = new TransactionBuilder(account, {
    fee: '100',
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(operation)
    .setTimeout(30)
    .build()

  return transaction.toEnvelope().toXdr()
}

function createContractInvocationEnvelope(
  invokedContractId: string,
  args: xdr.ScVal[] = [],
): Uint8Array {
  return createEnvelope(
    Operation.invokeContractFunction({
      contract: invokedContractId,
      function: 'test',
      args,
    }),
  )
}

function createPaymentEnvelope(): Uint8Array {
  const destination = Keypair.random().publicKey()

  return createEnvelope(
    Operation.payment({
      destination,
      asset: Asset.native(),
      amount: '1',
    }),
  )
}

describe('checkContractMatch', () => {
  it('matches the actual invoked contract address', () => {
    const envelope = createContractInvocationEnvelope(contractId)

    expect(checkContractMatch(envelope, contractId)).toBe(true)
  })

  it('rejects a different invoked contract address', () => {
    const envelope = createContractInvocationEnvelope(otherContractId)

    expect(checkContractMatch(envelope, contractId)).toBe(false)
  })

  it('does not match contract bytes found only inside invocation arguments', () => {
    const argumentContainingContractBytes = xdr.ScVal.scvBytes(
      Buffer.from(contractBytes),
    )
    const envelope = createContractInvocationEnvelope(
      otherContractId,
      [argumentContainingContractBytes],
    )

    expect(checkContractMatch(envelope, contractId)).toBe(false)
  })

  it('returns no_invocation when the envelope has no contract invocation', () => {
    const envelope = createPaymentEnvelope()

    expect(checkContractMatch(envelope, contractId)).toBe('no_invocation')
  })

  it('rejects malformed contract IDs and malformed envelopes', () => {
    expect(checkContractMatch(new Uint8Array(), contractId)).toBe(false)
    expect(checkContractMatch(new Uint8Array(32), '0x' + contractId)).toBe(false)
    expect(checkContractMatch(new Uint8Array([255, 1, 2, 3]), contractId)).toBe(false)
  })
})

describe('lookupByVideoHash source handling', () => {
  beforeEach(() => {
    getAccountMock.mockReset()
  })

  it('does not call getAccount when no source address is given', async () => {
    try {
      await lookupByVideoHash({
        videoHash: '00'.repeat(32),
        rpcUrl: 'https://rpc.example.test',
        contractId,
      })
    } catch {
      // Network errors from the unreachable RPC are irrelevant here.
    }

    expect(getAccountMock).not.toHaveBeenCalled()
  })
})

describe('env defaults', () => {
  const originalRpcUrl = process.env.HARPOCRATES_RPC_URL
  const originalContractId = process.env.HARPOCRATES_CONTRACT_ID

  beforeEach(() => {
    process.env.HARPOCRATES_RPC_URL = 'https://env-rpc.example.org'
    process.env.HARPOCRATES_CONTRACT_ID = contractId
  })

  afterEach(() => {
    if (originalRpcUrl === undefined) {
      delete process.env.HARPOCRATES_RPC_URL
    } else {
      process.env.HARPOCRATES_RPC_URL = originalRpcUrl
    }

    if (originalContractId === undefined) {
      delete process.env.HARPOCRATES_CONTRACT_ID
    } else {
      process.env.HARPOCRATES_CONTRACT_ID = originalContractId
    }
  })

  it('uses env contract ID when no flag is provided', () => {
    const envelope = createContractInvocationEnvelope(contractId)

    expect(
      checkContractMatch(envelope, process.env.HARPOCRATES_CONTRACT_ID),
    ).toBe(true)
  })

  it('prefers explicit contract ID over env value', () => {
    const envelope = createContractInvocationEnvelope(contractId)

    expect(checkContractMatch(envelope, otherContractId)).toBe(false)
    expect(checkContractMatch(envelope, contractId)).toBe(true)
  })

  it('rejects an invalid env contract ID', () => {
    process.env.HARPOCRATES_CONTRACT_ID = 'not-a-contract-id'
    const envelope = createContractInvocationEnvelope(contractId)

    expect(
      checkContractMatch(envelope, process.env.HARPOCRATES_CONTRACT_ID),
    ).toBe(false)
  })
})
