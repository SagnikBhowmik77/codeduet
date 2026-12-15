// Redesign phase 5: classic practice problems with tests, for when the AI interviewer is not
// available (no key, the free quota is used up, or Gemini is down). Each one reads its input from
// stdin and prints its answer, so the same tests work in Python and JavaScript, and the browser
// runs them as homework tests are run. test/practice.test.ts checks every example against a
// reference solution, so an expected output here cannot be wrong unnoticed.

export type LibraryExample = { input: string; output: string };
export type BankProblem = {
  id: string;
  title: string;
  difficulty: 'easy' | 'medium' | 'hard';
  topic: string;
  statement: string;
  examples: LibraryExample[];
  hint: string;
};

export const PRACTICE_BANK: readonly BankProblem[] = [
  {
    id: 'bank-sum',
    title: 'Sum of a list',
    difficulty: 'easy',
    topic: 'arrays',
    statement: 'The first line has a number n. The second line has n integers, separated by spaces. Print their sum.',
    examples: [
      { input: '5\n1 2 3 4 5', output: '15' },
      { input: '1\n-7', output: '-7' },
      { input: '3\n0 0 0', output: '0' },
    ],
    hint: 'Split the second line on spaces, turn each piece into a number, and add them up in one pass.',
  },
  {
    id: 'bank-reverse-words',
    title: 'Reverse the words',
    difficulty: 'easy',
    topic: 'strings',
    statement: 'One line of text is given. Print its words in reverse order, separated by single spaces. Extra spaces between or around the words are dropped.',
    examples: [
      { input: 'the sky is blue', output: 'blue is sky the' },
      { input: '  hello   world  ', output: 'world hello' },
      { input: 'a', output: 'a' },
    ],
    hint: 'Splitting on runs of whitespace (not on a single space) gives just the words; reverse that list and join it.',
  },
  {
    id: 'bank-brackets',
    title: 'Balanced brackets',
    difficulty: 'easy',
    topic: 'stacks and queues',
    statement: 'One line made of the characters ( ) [ ] { } is given. Print true if every bracket is closed by the same kind, in the right order, and false otherwise.',
    examples: [
      { input: '()[]{}', output: 'true' },
      { input: '([)]', output: 'false' },
      { input: '{[]}', output: 'true' },
      { input: '(', output: 'false' },
    ],
    hint: 'Push each opening bracket on a stack; a closing bracket must match the top. At the end the stack must be empty.',
  },
  {
    id: 'bank-two-sum',
    title: 'Two numbers that add up',
    difficulty: 'easy',
    topic: 'hash maps',
    statement: 'The first line has n and a target. The second line has n integers. Exactly one pair of different positions i < j has values adding up to the target. Print i and j (counting from 0), separated by a space.',
    examples: [
      { input: '4 9\n2 7 11 15', output: '0 1' },
      { input: '3 6\n3 2 4', output: '1 2' },
      { input: '2 6\n3 3', output: '0 1' },
    ],
    hint: 'Walk the list once, remembering where each value was seen. For each value, check whether target minus it was seen already.',
  },
  {
    id: 'bank-binary-search',
    title: 'Find it in a sorted list',
    difficulty: 'easy',
    topic: 'binary search',
    statement: 'The first line has n and a number x. The second line has n distinct integers in increasing order. Print the position of x (counting from 0), or -1 if it is not there. Aim for O(log n).',
    examples: [
      { input: '6 9\n-1 0 3 5 9 12', output: '4' },
      { input: '6 2\n-1 0 3 5 9 12', output: '-1' },
      { input: '1 5\n5', output: '0' },
    ],
    hint: 'Keep a low and a high end. Look at the middle: if it is too small, the answer is to its right; if too big, to its left.',
  },
  {
    id: 'bank-stairs',
    title: 'Climbing stairs',
    difficulty: 'easy',
    topic: 'dynamic programming',
    statement: 'A staircase has n steps (1 ≤ n ≤ 45). Each move climbs 1 or 2 steps. Print how many different ways there are to reach the top.',
    examples: [
      { input: '2', output: '2' },
      { input: '3', output: '3' },
      { input: '5', output: '8' },
      { input: '10', output: '89' },
    ],
    hint: 'The last move was 1 step or 2 steps, so ways(n) = ways(n − 1) + ways(n − 2). Keep only the last two values.',
  },
  {
    id: 'bank-longest-unique',
    title: 'Longest run without a repeat',
    difficulty: 'medium',
    topic: 'sliding window',
    statement: 'One line of lowercase letters is given. Print the length of the longest stretch of consecutive characters in which no character repeats.',
    examples: [
      { input: 'abcabcbb', output: '3' },
      { input: 'bbbbb', output: '1' },
      { input: 'pwwkew', output: '3' },
      { input: 'dvdf', output: '3' },
    ],
    hint: 'Grow a window to the right; when the new character is already inside, move the left end just past its last position.',
  },
  {
    id: 'bank-max-subarray',
    title: 'Largest sum of a stretch',
    difficulty: 'medium',
    topic: 'dynamic programming',
    statement: 'The first line has n (at least 1). The second line has n integers. Print the largest sum of a non-empty stretch of consecutive numbers.',
    examples: [
      { input: '9\n-2 1 -3 4 -1 2 1 -5 4', output: '6' },
      { input: '1\n1', output: '1' },
      { input: '5\n5 4 -1 7 8', output: '23' },
      { input: '3\n-3 -1 -2', output: '-1' },
    ],
    hint: 'For each position, the best stretch ending there either starts fresh or extends the best one ending just before it.',
  },
  {
    id: 'bank-merge-intervals',
    title: 'Merge overlapping intervals',
    difficulty: 'medium',
    topic: 'sorting',
    statement: 'The first line has n. Each of the next n lines has an interval "a b" with a ≤ b, in any order. Merge the intervals that overlap or touch, and print the result one per line as "a b", from left to right.',
    examples: [
      { input: '4\n1 3\n2 6\n8 10\n15 18', output: '1 6\n8 10\n15 18' },
      { input: '2\n1 4\n4 5', output: '1 5' },
      { input: '3\n5 6\n1 2\n2 3', output: '1 3\n5 6' },
    ],
    hint: 'Sort by start. Walk through them, extending the last merged interval while the next one starts at or before its end.',
  },
  {
    id: 'bank-islands',
    title: 'Count the islands',
    difficulty: 'medium',
    topic: 'graphs',
    statement: 'The first line has r and c. The next r lines each have c characters, 1 for land and 0 for water. Land cells that touch up, down, left or right form one island. Print the number of islands.',
    examples: [
      { input: '4 5\n11110\n11010\n11000\n00000', output: '1' },
      { input: '4 5\n11000\n11000\n00100\n00011', output: '3' },
      { input: '1 1\n0', output: '0' },
    ],
    hint: 'Scan every cell. Each time you find unvisited land, count one island and flood-fill (BFS or DFS) all the land joined to it.',
  },
];
