// JSX sample: highlights tags, attributes, expressions.
import { useState } from 'react'

export default function Counter({ start = 0 }) {
  const [count, setCount] = useState(start)
  return (
    <div className="counter">
      <button onClick={() => setCount(count + 1)}>plus</button>
      <span>{count}</span>
    </div>
  )
}
