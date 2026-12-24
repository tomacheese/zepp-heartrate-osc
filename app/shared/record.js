import { readFileSync, writeFileSync } from '@zos/fs'

// A file of its own per writer: a shared LocalStorage can be written back from an older copy
export const readRecord = (name) => {
  try {
    const text = readFileSync({
      path: `${name}.json`,
      options: { encoding: 'utf8' },
    })
    return text ? JSON.parse(text) : undefined
  } catch (error) {
    console.log(`read failed: ${name} ${error}`)
  }
}

export const writeRecord = (name, value) => {
  try {
    writeFileSync({
      path: `${name}.json`,
      data: JSON.stringify(value),
      options: { encoding: 'utf8' },
    })
  } catch (error) {
    console.log(`write failed: ${name} ${error}`)
  }
}
