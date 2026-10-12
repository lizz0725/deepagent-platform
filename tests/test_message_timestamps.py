import os
import unittest
from datetime import datetime

os.environ.setdefault('DEEPSEEK_API_KEY', 'test-key')
from langchain_core.messages import AIMessage, HumanMessage
from langchain.agents import create_agent
from langchain_core.language_models.fake_chat_models import FakeListChatModel
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.graph import add_messages
from deepagent_app.agent_runtime import MessageTimestampMiddleware
from deepagent_app.web import _conversation_history_messages


class MessageTimestampTests(unittest.IsolatedAsyncioTestCase):
    async def test_new_messages_are_stamped_and_survive_history(self):
        middleware = MessageTimestampMiddleware()
        old = HumanMessage(content='old', id='old')
        user = HumanMessage(content='new', id='user')
        state = {'messages': [old, user]}
        update = await middleware.abefore_agent(state, None)
        state['messages'] = add_messages(state['messages'], update['messages'])
        self.assertEqual(len(state['messages']), 2)
        self.assertNotIn('created_at', old.additional_kwargs)
        timestamp = state['messages'][-1].additional_kwargs['created_at']
        self.assertIsNotNone(datetime.fromisoformat(timestamp).tzinfo)
        self.assertIsNone(await middleware.abefore_agent(state, None))
        state['messages'].append(AIMessage(content='answer', id='answer'))
        update = await middleware.aafter_model(state, None)
        state['messages'] = add_messages(state['messages'], update['messages'])
        history = _conversation_history_messages(state['messages'])
        self.assertIsNone(history[0]['created_at'])
        self.assertEqual(history[1]['created_at'], timestamp)
        self.assertIsNotNone(history[2]['created_at'])

    def test_empty_and_resume_ai_history_do_not_stamp_user_time(self):
        middleware = MessageTimestampMiddleware()
        self.assertIsNone(middleware.before_agent({'messages': []}, None))
        self.assertIsNone(middleware.before_agent({'messages': [AIMessage(content='old')]}, None))

    async def test_timestamps_survive_real_graph_checkpoint(self):
        agent = create_agent(FakeListChatModel(responses=['hello']),
                             middleware=[MessageTimestampMiddleware()],
                             checkpointer=InMemorySaver())
        config = {'configurable': {'thread_id': 'timestamp-test'}}
        await agent.ainvoke({'messages': [{'role': 'user', 'content': 'hi'}]}, config)
        snapshot = await agent.aget_state(config)
        messages = snapshot.values['messages']
        self.assertEqual(len(messages), 2)
        self.assertTrue(all(m.additional_kwargs.get('created_at') for m in messages))
