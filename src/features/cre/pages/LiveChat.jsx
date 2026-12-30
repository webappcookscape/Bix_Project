import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
    Search,
    Send,
    Smile,
    Bot,
    CheckCheck,
    Clock,
    AlertCircle,
    Reply,
    Edit2,
    Trash2,
    FileText,
    Download,
    User,
    Phone,
    X,
    ChevronLeft,
    MoreVertical,
    MessageSquare,
    Plus,
    Sparkles
} from 'lucide-react';
import { format, isToday, isYesterday } from 'date-fns';
import toast from 'react-hot-toast';
import api from '../../../shared/utils/axios';

const QUICK_EMOJIS = ['👍', '❤️', '😂', '😮', '🙏', '🎉', '🔥', '✅'];
const COMPOSER_EMOJIS = ['😊', '👋', '🙏', '👍', '❤️', '🎉', '🏠', '📐', '✨', '📞', '✅', '🔥'];

const getMediaBaseUrl = () => {
    const apiUrl = import.meta.env.VITE_API_URL || (import.meta.env.PROD ? '/api' : 'http://localhost:5001/api');
    return apiUrl.replace(/\/api\/?$/, '');
};

const formatDateGroupLabel = (dateStr) => {
    const d = new Date(dateStr);
    if (Number.isNaN(d.getTime())) return 'Recent';
    if (isToday(d)) return 'Today';
    if (isYesterday(d)) return 'Yesterday';
    return format(d, 'MMMM d, yyyy');
};

const formatShortTime = (dateStr) => {
    if (!dateStr) return '';
    const d = new Date(dateStr);
    if (Number.isNaN(d.getTime())) return '';
    if (isToday(d)) return format(d, 'h:mm a');
    if (isYesterday(d)) return 'Yesterday';
    return format(d, 'dd/MM/yy');
};

const formatBubbleTime = (dateStr) => {
    if (!dateStr) return '';
    const d = new Date(dateStr);
    if (Number.isNaN(d.getTime())) return '';
    return format(d, 'h:mm a');
};

const LiveChat = () => {
    const user = JSON.parse(localStorage.getItem('user') || '{}');
    const isReadOnly = (user.role || '').toUpperCase() === 'VIEW_ONLY_ADMIN';
    const mediaBaseUrl = getMediaBaseUrl();

    const [contacts, setContacts] = useState([]);
    const [campaigns, setCampaigns] = useState([]);
    const [selectedContact, setSelectedContact] = useState(null);
    const [messages, setMessages] = useState([]);
    const [loadingChats, setLoadingChats] = useState(true);
    const [loadingMessages, setLoadingMessages] = useState(false);

    const [searchTerm, setSearchTerm] = useState('');
    const [filterMode, setFilterMode] = useState('all'); // 'all' | 'unread'
    const [selectedCampaignId, setSelectedCampaignId] = useState('');
    const [botEnabled, setBotEnabled] = useState(false);
    const [togglingBot, setTogglingBot] = useState(false);

    const [composerText, setComposerText] = useState('');
    const [sending, setSending] = useState(false);
    const [replyingTo, setReplyingTo] = useState(null);
    const [showComposerEmoji, setShowComposerEmoji] = useState(false);

    const [activeActionMsgId, setActiveActionMsgId] = useState(null);
    const [reactPickerMsgId, setReactPickerMsgId] = useState(null);
    const [editingMsg, setEditingMsg] = useState(null);
    const [editDraft, setEditDraft] = useState('');
    const [deleteModalMsg, setDeleteModalMsg] = useState(null);
    const [previewImageUrl, setPreviewImageUrl] = useState(null);
    const [newChatOpen, setNewChatOpen] = useState(false);
    const [newContactForm, setNewContactForm] = useState({ name: '', phone: '' });
    const [sendingTemplate, setSendingTemplate] = useState(false);

    const messagesContainerRef = useRef(null);
    const messageRefs = useRef({});
    const isNearBottomRef = useRef(true);
    const prevContactIdRef = useRef(null);

    const scrollToBottom = useCallback((smooth = false) => {
        const el = messagesContainerRef.current;
        if (!el) return;
        el.scrollTo({
            top: el.scrollHeight,
            behavior: smooth ? 'smooth' : 'auto'
        });
    }, []);

    const handleScroll = () => {
        const el = messagesContainerRef.current;
        if (!el) return;
        const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
        isNearBottomRef.current = distanceFromBottom < 120;
    };

    const fetchChats = useCallback(async (silent = false) => {
        try {
            if (!silent) setLoadingChats(true);
            const params = {};
            if (filterMode === 'unread') params.unread = 'true';
            if (selectedCampaignId) params.campaignId = selectedCampaignId;

            const res = await api.get('/chats', { params });
            setContacts(res.data || []);
        } catch (err) {
            if (!silent) {
                console.error('[LiveChat] Failed to fetch chats:', err);
            }
        } finally {
            if (!silent) setLoadingChats(false);
        }
    }, [filterMode, selectedCampaignId]);

    const fetchMeta = useCallback(async () => {
        try {
            const [botRes, campRes] = await Promise.all([
                api.get('/chats/bot-status'),
                api.get('/chats/campaigns')
            ]);
            setBotEnabled(Boolean(botRes.data?.enabled));
            setCampaigns(campRes.data || []);
        } catch (err) {
            console.error('[LiveChat] Failed to fetch bot/campaigns:', err);
        }
    }, []);

    const markContactRead = useCallback(async (contactId) => {
        if (isReadOnly || !contactId) return;
        try {
            await api.post(`/chats/${contactId}/read`);
            setContacts((prev) =>
                prev.map((c) => (c.id === contactId ? { ...c, unread_count: 0 } : c))
            );
        } catch (err) {
            console.error('[LiveChat] markAsRead error:', err);
        }
    }, [isReadOnly]);

    const fetchMessages = useCallback(async (contactId, silent = false) => {
        if (!contactId) return;
        try {
            if (!silent) setLoadingMessages(true);
            const res = await api.get(`/chats/${contactId}/messages`);
            setMessages(res.data || []);

            const hasUnread = (res.data || []).some((m) => m.direction === 'inbound' && !m.is_read);
            if (hasUnread && !isReadOnly) {
                markContactRead(contactId);
            }
        } catch (err) {
            if (!silent) {
                console.error('[LiveChat] Failed to fetch messages:', err);
                toast.error('Failed to load messages');
            }
        } finally {
            if (!silent) setLoadingMessages(false);
        }
    }, [isReadOnly, markContactRead]);

    // Initial load + 10s contact list polling
    useEffect(() => {
        fetchMeta();
    }, [fetchMeta]);

    useEffect(() => {
        fetchChats(false);
        const interval = setInterval(() => fetchChats(true), 10000);
        return () => clearInterval(interval);
    }, [fetchChats]);

    // Active chat polling every 5s
    useEffect(() => {
        if (!selectedContact?.id) {
            setMessages([]);
            return;
        }
        const contactChanged = prevContactIdRef.current !== selectedContact.id;
        prevContactIdRef.current = selectedContact.id;
        if (contactChanged) {
            isNearBottomRef.current = true;
        }

        fetchMessages(selectedContact.id, false);
        const interval = setInterval(() => fetchMessages(selectedContact.id, true), 5000);
        return () => clearInterval(interval);
    }, [selectedContact?.id, fetchMessages]);

    // Auto-scroll only when near bottom
    useEffect(() => {
        if (isNearBottomRef.current) {
            scrollToBottom(false);
        }
    }, [messages, scrollToBottom]);

    const handleToggleBot = async () => {
        if (isReadOnly || togglingBot) return;
        try {
            setTogglingBot(true);
            const nextState = !botEnabled;
            const res = await api.post('/chats/bot-status', { enabled: nextState });
            setBotEnabled(Boolean(res.data?.enabled));
            toast.success(`Auto-reply bot ${res.data?.enabled ? 'enabled' : 'disabled'}`);
        } catch (err) {
            toast.error('Failed to update bot status');
        } finally {
            setTogglingBot(false);
        }
    };

    const handleSendTemplate = async (targetContact = selectedContact) => {
        if (isReadOnly || !targetContact || sendingTemplate) return;
        try {
            setSendingTemplate(true);
            const res = await api.post('/chats/send-template', {
                contactId: targetContact.id
            });
            if (res.data?.message && selectedContact?.id === targetContact.id) {
                setMessages((prev) => [...prev, res.data.message]);
                isNearBottomRef.current = true;
                setTimeout(() => scrollToBottom(true), 50);
            }
            toast.success('vistors_review template sent!');
            fetchChats(true);
        } catch (err) {
            toast.error(err.response?.data?.error || 'Failed to send vistors_review template');
        } finally {
            setSendingTemplate(false);
        }
    };

    const handleCreateContact = async (e, sendTemplateToo = false) => {
        e.preventDefault();
        if (isReadOnly || !newContactForm.phone.trim()) return;
        try {
            const res = await api.post('/chats/contacts', newContactForm);
            const created = res.data;
            setContacts((prev) => {
                const without = prev.filter((c) => c.id !== created.id);
                return [created, ...without];
            });
            setSelectedContact(created);
            setNewChatOpen(false);
            setNewContactForm({ name: '', phone: '' });
            if (sendTemplateToo) {
                await handleSendTemplate(created);
            }
        } catch (err) {
            toast.error(err.response?.data?.error || 'Failed to create contact');
        }
    };

    const handleSendMessage = async (e) => {
        e.preventDefault();
        if (isReadOnly || !selectedContact || !composerText.trim() || sending) return;

        const text = composerText.trim();
        const parentMessageId = replyingTo?.message_id || null;

        try {
            setSending(true);
            const res = await api.post('/chats/send', {
                contactId: selectedContact.id,
                body: text,
                parentMessageId
            });
            setMessages((prev) => [...prev, res.data]);
            setComposerText('');
            setReplyingTo(null);
            setShowComposerEmoji(false);
            isNearBottomRef.current = true;
            setTimeout(() => scrollToBottom(true), 50);
            fetchChats(true);
        } catch (err) {
            toast.error(err.response?.data?.error || 'Failed to send WhatsApp message');
            if (err.response?.data?.message) {
                setMessages((prev) => [...prev, err.response.data.message]);
            }
        } finally {
            setSending(false);
        }
    };

    const handleReact = async (msg, emoji) => {
        if (isReadOnly || !selectedContact || !msg.message_id) return;
        try {
            const nextEmoji = msg.reaction === emoji ? '' : emoji;
            await api.post('/chats/react', {
                contactId: selectedContact.id,
                messageId: msg.message_id,
                emoji: nextEmoji
            });
            setMessages((prev) =>
                prev.map((m) => (m.id === msg.id ? { ...m, reaction: nextEmoji || null } : m))
            );
            setReactPickerMsgId(null);
        } catch (err) {
            toast.error(err.response?.data?.error || 'Failed to react');
        }
    };

    const handleSaveEdit = async (e) => {
        e.preventDefault();
        if (isReadOnly || !editingMsg || !editDraft.trim()) return;
        try {
            const res = await api.put(`/chats/messages/${editingMsg.id}`, {
                content: editDraft.trim()
            });
            setMessages((prev) => prev.map((m) => (m.id === editingMsg.id ? res.data : m)));
            setEditingMsg(null);
            setEditDraft('');
            toast.success('Message updated');
        } catch (err) {
            toast.error(err.response?.data?.error || 'Failed to edit message');
        }
    };

    const handleDelete = async (mode) => {
        if (isReadOnly || !deleteModalMsg) return;
        try {
            await api.delete(`/chats/messages/${deleteModalMsg.id}`, { params: { mode } });
            if (mode === 'me') {
                setMessages((prev) => prev.filter((m) => m.id !== deleteModalMsg.id));
            } else {
                setMessages((prev) =>
                    prev.map((m) =>
                        m.id === deleteModalMsg.id
                            ? { ...m, is_deleted: true, content: '🚫 This message was deleted', reaction: null }
                            : m
                    )
                );
            }
            setDeleteModalMsg(null);
            toast.success('Message deleted');
        } catch (err) {
            toast.error(err.response?.data?.error || 'Failed to delete message');
        }
    };

    const scrollToParentMessage = (parentMessageId) => {
        const target = messageRefs.current[parentMessageId];
        if (target) {
            target.scrollIntoView({ behavior: 'smooth', block: 'center' });
            target.classList.add('ring-2', 'ring-orange-400');
            setTimeout(() => target.classList.remove('ring-2', 'ring-orange-400'), 1400);
        }
    };

    const filteredContacts = useMemo(() => {
        const q = searchTerm.toLowerCase().trim();
        if (!q) return contacts;
        return contacts.filter(
            (c) =>
                (c.name || '').toLowerCase().includes(q) ||
                (c.phone || '').toLowerCase().includes(q)
        );
    }, [contacts, searchTerm]);

    const groupedMessages = useMemo(() => {
        const groups = [];
        let currentLabel = null;
        for (const msg of messages) {
            const label = formatDateGroupLabel(msg.created_at);
            if (label !== currentLabel) {
                currentLabel = label;
                groups.push({ label, items: [msg] });
            } else {
                groups[groups.length - 1].items.push(msg);
            }
        }
        return groups;
    }, [messages]);

    const renderStatusTick = (status) => {
        if (status === 'read') {
            return <CheckCheck className="w-3.5 h-3.5 text-sky-500 inline ml-1" />;
        }
        if (status === 'delivered' || status === 'sent') {
            return <CheckCheck className="w-3.5 h-3.5 text-slate-400 inline ml-1" />;
        }
        if (status === 'failed') {
            return <AlertCircle className="w-3.5 h-3.5 text-rose-500 inline ml-1" title="Failed to send" />;
        }
        return <Clock className="w-3 h-3 text-slate-400 inline ml-1" />;
    };

    const renderMessageBody = (msg) => {
        if (msg.is_deleted) {
            return <p className="text-xs italic text-slate-500">{msg.content}</p>;
        }

        if (msg.type === 'image') {
            const src = msg.content?.startsWith('http')
                ? msg.content
                : `${mediaBaseUrl}${msg.content}`;
            return (
                <button
                    type="button"
                    onClick={() => setPreviewImageUrl(src)}
                    className="block rounded-lg overflow-hidden border border-black/5 max-w-[240px] cursor-pointer"
                >
                    <img
                        src={src}
                        alt="WhatsApp attachment"
                        className="max-h-64 w-auto object-cover hover:opacity-95 transition"
                    />
                </button>
            );
        }

        if (msg.type === 'document') {
            const [filePath, fileName] = String(msg.content || '').split('|');
            const href = filePath?.startsWith('http') ? filePath : `${mediaBaseUrl}${filePath}`;
            return (
                <a
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    download={fileName || 'document'}
                    className="flex items-center gap-3 p-2.5 rounded-xl bg-white/70 border border-slate-200 hover:bg-white transition min-w-[200px]"
                >
                    <div className="p-2 rounded-lg bg-orange-50 text-orange-600">
                        <FileText className="w-5 h-5" />
                    </div>
                    <div className="flex-1 min-w-0">
                        <p className="text-xs font-bold text-slate-800 truncate">{fileName || 'Document'}</p>
                        <p className="text-[10px] text-slate-400">Click to download</p>
                    </div>
                    <Download className="w-4 h-4 text-slate-400 shrink-0" />
                </a>
            );
        }

        if (msg.type === 'contacts') {
            let parsed = [];
            try {
                parsed = JSON.parse(msg.content || '[]');
            } catch {
                parsed = [];
            }
            if (!Array.isArray(parsed) || parsed.length === 0) {
                return <p className="text-xs text-slate-600">Shared contact</p>;
            }
            return (
                <div className="space-y-2 min-w-[200px]">
                    {parsed.map((c, idx) => (
                        <div key={idx} className="p-2.5 rounded-xl bg-white/80 border border-slate-200 flex items-center gap-2.5">
                            <div className="w-8 h-8 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                                <User className="w-4 h-4" />
                            </div>
                            <div className="min-w-0">
                                <p className="text-xs font-bold text-slate-800 truncate">
                                    {c.name?.formatted_name || c.name?.first_name || 'Contact'}
                                </p>
                                {c.phones?.[0]?.phone && (
                                    <p className="text-[11px] text-slate-500 flex items-center gap-1">
                                        <Phone className="w-3 h-3" /> {c.phones[0].phone}
                                    </p>
                                )}
                            </div>
                        </div>
                    ))}
                </div>
            );
        }

        return (
            <p className="text-sm text-slate-800 whitespace-pre-wrap break-words leading-relaxed">
                {msg.content}
            </p>
        );
    };

    return (
        <div className="bg-white rounded-[28px] border border-slate-200 shadow-sm overflow-hidden flex h-[calc(100vh-13rem)] min-h-[540px]">
            {/* LEFT SIDEBAR: CONVERSATIONS */}
            <div className={`${selectedContact ? 'hidden md:flex' : 'flex'} w-full md:w-[340px] lg:w-[370px] border-r border-slate-200 flex-col bg-white shrink-0`}>
                {/* Header */}
                <div className="p-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
                    <div className="flex items-center gap-2.5">
                        <div className="w-9 h-9 rounded-xl bg-emerald-500 text-white flex items-center justify-center shadow-sm">
                            <MessageSquare className="w-4 h-4" />
                        </div>
                        <div>
                            <h2 className="text-sm font-black text-slate-900 tracking-wide uppercase">Live Chat</h2>
                            <p className="text-[10px] font-bold text-slate-400">WhatsApp Cloud API</p>
                        </div>
                    </div>

                    <div className="flex items-center gap-2">
                        {!isReadOnly && (
                            <button
                                type="button"
                                onClick={() => setNewChatOpen(true)}
                                title="Start new WhatsApp chat"
                                className="p-1.5 rounded-full bg-emerald-500 text-white hover:bg-emerald-600 transition shadow-sm"
                            >
                                <Plus className="w-3.5 h-3.5" />
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={handleToggleBot}
                            disabled={isReadOnly || togglingBot}
                            title={isReadOnly ? 'Read-only access' : 'Toggle global auto-reply bot'}
                            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[10px] font-black uppercase tracking-wider border transition ${
                                botEnabled
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : 'bg-slate-100 text-slate-500 border-slate-200'
                            } ${isReadOnly ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer hover:opacity-90'}`}
                        >
                            <Bot className="w-3.5 h-3.5" />
                            Bot: {botEnabled ? 'ON' : 'OFF'}
                        </button>
                    </div>
                </div>

                {/* Search & Filters */}
                <div className="p-3 border-b border-slate-100 space-y-2.5">
                    <div className="relative">
                        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                            type="text"
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                            placeholder="Search name or phone..."
                            className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-emerald-500"
                        />
                    </div>

                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            onClick={() => setFilterMode('all')}
                            className={`px-3 py-1 rounded-full text-[11px] font-bold transition ${
                                filterMode === 'all'
                                    ? 'bg-emerald-500 text-white'
                                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                            }`}
                        >
                            All
                        </button>
                        <button
                            type="button"
                            onClick={() => setFilterMode('unread')}
                            className={`px-3 py-1 rounded-full text-[11px] font-bold transition ${
                                filterMode === 'unread'
                                    ? 'bg-emerald-500 text-white'
                                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                            }`}
                        >
                            Unread
                        </button>
                        <select
                            value={selectedCampaignId}
                            onChange={(e) => setSelectedCampaignId(e.target.value)}
                            className="ml-auto max-w-[140px] px-2.5 py-1 rounded-full text-[11px] font-bold bg-slate-100 text-slate-600 border border-slate-200 focus:outline-none"
                        >
                            <option value="">Campaigns</option>
                            {campaigns.map((camp) => (
                                <option key={camp.id} value={camp.id}>
                                    {camp.name}
                                </option>
                            ))}
                        </select>
                    </div>
                </div>

                {/* Conversation List */}
                <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
                    {loadingChats ? (
                        <div className="p-8 text-center text-xs text-slate-400">Loading conversations...</div>
                    ) : filteredContacts.length === 0 ? (
                        <div className="p-8 text-center text-xs text-slate-400">
                            No conversations found.
                        </div>
                    ) : (
                        filteredContacts.map((contact) => {
                            const isSelected = selectedContact?.id === contact.id;
                            const initial = (contact.name || contact.phone || '?').charAt(0).toUpperCase();
                            return (
                                <button
                                    key={contact.id}
                                    type="button"
                                    onClick={() => {
                                        setSelectedContact(contact);
                                        setReplyingTo(null);
                                        setEditingMsg(null);
                                    }}
                                    className={`w-full text-left px-4 py-3 flex items-center gap-3 transition hover:bg-slate-50 ${
                                        isSelected ? 'bg-emerald-50/70' : ''
                                    }`}
                                >
                                    <div className="w-10 h-10 rounded-full bg-emerald-100 text-emerald-700 font-black text-sm flex items-center justify-center shrink-0">
                                        {initial}
                                    </div>
                                    <div className="flex-1 min-w-0">
                                        <div className="flex items-center justify-between gap-2">
                                            <p className="text-sm font-bold text-slate-900 truncate">
                                                {contact.name || contact.phone}
                                            </p>
                                            <span className="text-[10px] text-slate-400 shrink-0">
                                                {formatShortTime(contact.last_message_at)}
                                            </span>
                                        </div>
                                        <div className="flex items-center justify-between gap-2 mt-0.5">
                                            <p className="text-xs text-slate-500 truncate">
                                                {contact.last_message || contact.phone}
                                            </p>
                                            {contact.unread_count > 0 && (
                                                <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-emerald-500 text-white text-[10px] font-black flex items-center justify-center shrink-0">
                                                    {contact.unread_count}
                                                </span>
                                            )}
                                        </div>
                                    </div>
                                </button>
                            );
                        })
                    )}
                </div>
            </div>

            {/* RIGHT CHAT WINDOW */}
            <div className={`${selectedContact ? 'flex' : 'hidden md:flex'} flex-1 flex-col bg-[#efeae2]`}>
                {!selectedContact ? (
                    <div className="flex-1 flex flex-col items-center justify-center text-center p-8">
                        <div className="w-16 h-16 rounded-full bg-white shadow-sm flex items-center justify-center text-emerald-500 mb-4">
                            <MessageSquare className="w-8 h-8" />
                        </div>
                        <h3 className="text-base font-black text-slate-800">Cookscape Live Chat</h3>
                        <p className="text-xs text-slate-500 mt-1 max-w-xs">
                            Select a conversation from the left to view WhatsApp messages, reply, react, or manage chats.
                        </p>
                    </div>
                ) : (
                    <>
                        {/* Active Chat Header */}
                        <div className="px-4 py-3 bg-white border-b border-slate-200 flex items-center justify-between">
                            <div className="flex items-center gap-3 min-w-0">
                                <button
                                    type="button"
                                    onClick={() => setSelectedContact(null)}
                                    className="md:hidden p-1.5 rounded-lg hover:bg-slate-100 text-slate-600"
                                >
                                    <ChevronLeft className="w-5 h-5" />
                                </button>
                                <div className="w-9 h-9 rounded-full bg-emerald-100 text-emerald-700 font-black text-sm flex items-center justify-center shrink-0">
                                    {(selectedContact.name || selectedContact.phone || '?').charAt(0).toUpperCase()}
                                </div>
                                <div className="min-w-0">
                                    <h3 className="text-sm font-bold text-slate-900 truncate">
                                        {selectedContact.name || selectedContact.phone}
                                    </h3>
                                    <p className="text-[11px] text-slate-500">{selectedContact.phone}</p>
                                </div>
                            </div>
                            <div className="flex items-center gap-2">
                                {!isReadOnly && (
                                    <button
                                        type="button"
                                        onClick={() => handleSendTemplate(selectedContact)}
                                        disabled={sendingTemplate}
                                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 text-[10px] font-black uppercase tracking-wider transition disabled:opacity-50"
                                    >
                                        <Sparkles className="w-3.5 h-3.5" />
                                        {sendingTemplate ? 'Sending...' : 'Send vistors_review'}
                                    </button>
                                )}
                                {isReadOnly && (
                                    <span className="px-2.5 py-1 rounded-full bg-amber-50 text-amber-700 border border-amber-200 text-[10px] font-black uppercase tracking-wider">
                                        Read Only
                                    </span>
                                )}
                            </div>
                        </div>

                        {/* Messages List */}
                        <div
                            ref={messagesContainerRef}
                            onScroll={handleScroll}
                            className="flex-1 overflow-y-auto px-4 py-4 space-y-4"
                        >
                            {loadingMessages ? (
                                <div className="text-center text-xs text-slate-500 py-8">Loading messages...</div>
                            ) : groupedMessages.length === 0 ? (
                                <div className="text-center text-xs text-slate-500 py-8">No messages yet.</div>
                            ) : (
                                groupedMessages.map((group) => (
                                    <div key={group.label} className="space-y-2.5">
                                        {/* Sticky Date Header */}
                                        <div className="sticky top-1 z-10 flex justify-center">
                                            <span className="px-3 py-1 rounded-full bg-white/90 backdrop-blur-sm shadow-sm text-[10px] font-bold text-slate-600 border border-slate-200/70">
                                                {group.label}
                                            </span>
                                        </div>

                                        {group.items.map((msg) => {
                                            const isOutbound = msg.direction === 'outbound';
                                            return (
                                                <div
                                                    key={msg.id}
                                                    ref={(el) => {
                                                        if (msg.message_id && el) messageRefs.current[msg.message_id] = el;
                                                    }}
                                                    className={`flex ${isOutbound ? 'justify-end' : 'justify-start'}`}
                                                >
                                                    <div className="group relative max-w-[78%] sm:max-w-[68%]">
                                                        {/* Hover Action Bar */}
                                                        {!isReadOnly && !msg.is_deleted && (
                                                            <div
                                                                className={`absolute top-1 ${
                                                                    isOutbound ? '-left-20' : '-right-16'
                                                                } hidden group-hover:flex items-center gap-1 bg-white/95 border border-slate-200 rounded-full px-1.5 py-0.5 shadow-sm z-20`}
                                                            >
                                                                <button
                                                                    type="button"
                                                                    onClick={() =>
                                                                        setReactPickerMsgId(
                                                                            reactPickerMsgId === msg.id ? null : msg.id
                                                                        )
                                                                    }
                                                                    className="p-1 text-slate-500 hover:text-amber-500"
                                                                    title="React"
                                                                >
                                                                    <Smile className="w-3.5 h-3.5" />
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    onClick={() =>
                                                                        setActiveActionMsgId(
                                                                            activeActionMsgId === msg.id ? null : msg.id
                                                                        )
                                                                    }
                                                                    className="p-1 text-slate-500 hover:text-slate-800"
                                                                    title="Actions"
                                                                >
                                                                    <MoreVertical className="w-3.5 h-3.5" />
                                                                </button>
                                                            </div>
                                                        )}

                                                        {/* Quick Emoji Reaction Picker */}
                                                        {reactPickerMsgId === msg.id && (
                                                            <div
                                                                className={`absolute -top-9 ${
                                                                    isOutbound ? 'right-0' : 'left-0'
                                                                } bg-white border border-slate-200 rounded-full px-2 py-1 shadow-lg flex items-center gap-1 z-30`}
                                                            >
                                                                {QUICK_EMOJIS.map((em) => (
                                                                    <button
                                                                        key={em}
                                                                        type="button"
                                                                        onClick={() => handleReact(msg, em)}
                                                                        className="hover:scale-125 transition text-sm px-0.5"
                                                                    >
                                                                        {em}
                                                                    </button>
                                                                ))}
                                                            </div>
                                                        )}

                                                        {/* Action Dropdown */}
                                                        {activeActionMsgId === msg.id && (
                                                            <div
                                                                className={`absolute top-7 ${
                                                                    isOutbound ? 'right-0' : 'left-0'
                                                                } bg-white border border-slate-200 rounded-xl shadow-lg py-1 w-32 z-30 text-xs font-semibold`}
                                                            >
                                                                <button
                                                                    type="button"
                                                                    onClick={() => {
                                                                        setReplyingTo(msg);
                                                                        setActiveActionMsgId(null);
                                                                    }}
                                                                    className="w-full px-3 py-1.5 text-left hover:bg-slate-50 flex items-center gap-2 text-slate-700"
                                                                >
                                                                    <Reply className="w-3.5 h-3.5" /> Reply
                                                                </button>
                                                                {isOutbound && msg.type === 'text' && !msg.is_deleted && (
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => {
                                                                            setEditingMsg(msg);
                                                                            setEditDraft(msg.content || '');
                                                                            setActiveActionMsgId(null);
                                                                        }}
                                                                        className="w-full px-3 py-1.5 text-left hover:bg-slate-50 flex items-center gap-2 text-slate-700"
                                                                    >
                                                                        <Edit2 className="w-3.5 h-3.5" /> Edit
                                                                    </button>
                                                                )}
                                                                <button
                                                                    type="button"
                                                                    onClick={() => {
                                                                        setDeleteModalMsg(msg);
                                                                        setActiveActionMsgId(null);
                                                                    }}
                                                                    className="w-full px-3 py-1.5 text-left hover:bg-rose-50 flex items-center gap-2 text-rose-600"
                                                                >
                                                                    <Trash2 className="w-3.5 h-3.5" /> Delete
                                                                </button>
                                                            </div>
                                                        )}

                                                        {/* Bubble */}
                                                        <div
                                                            className={`rounded-2xl px-3.5 py-2 shadow-sm transition-all ${
                                                                isOutbound
                                                                    ? 'bg-[#dcf8c6] rounded-tr-sm'
                                                                    : 'bg-white rounded-tl-sm'
                                                            }`}
                                                        >
                                                            {/* Quoted Reply Preview */}
                                                            {msg.parent_message_id && (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => scrollToParentMessage(msg.parent_message_id)}
                                                                    className="w-full text-left mb-1.5 p-2 rounded-lg bg-black/5 border-l-4 border-emerald-500 text-xs hover:bg-black/10 transition"
                                                                >
                                                                    <p className="text-[10px] font-bold text-emerald-700">
                                                                        {msg.parent_direction === 'outbound' ? 'You' : (selectedContact.name || 'Contact')}
                                                                    </p>
                                                                    <p className="text-[11px] text-slate-600 truncate">
                                                                        {msg.parent_type === 'image'
                                                                            ? '📷 Image'
                                                                            : msg.parent_type === 'document'
                                                                                ? '📄 Document'
                                                                                : msg.parent_content || 'Original message'}
                                                                    </p>
                                                                </button>
                                                            )}

                                                            {/* Inline Edit Form or Body */}
                                                            {editingMsg?.id === msg.id ? (
                                                                <form onSubmit={handleSaveEdit} className="space-y-2 min-w-[200px]">
                                                                    <input
                                                                        type="text"
                                                                        value={editDraft}
                                                                        onChange={(e) => setEditDraft(e.target.value)}
                                                                        autoFocus
                                                                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-emerald-400 rounded-lg focus:outline-none"
                                                                    />
                                                                    <div className="flex justify-end gap-1.5">
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => setEditingMsg(null)}
                                                                            className="px-2 py-1 text-[10px] font-bold text-slate-500 hover:text-slate-700"
                                                                        >
                                                                            Cancel
                                                                        </button>
                                                                        <button
                                                                            type="submit"
                                                                            className="px-2.5 py-1 text-[10px] font-bold bg-emerald-600 text-white rounded-md"
                                                                        >
                                                                            Save
                                                                        </button>
                                                                    </div>
                                                                </form>
                                                            ) : (
                                                                renderMessageBody(msg)
                                                            )}

                                                            {/* Footer: Edited + Time + Read Receipt */}
                                                            <div className="flex items-center justify-end gap-1 mt-1">
                                                                {msg.is_edited && !msg.is_deleted && (
                                                                    <span className="text-[9px] italic text-slate-400 mr-1">
                                                                        edited
                                                                    </span>
                                                                )}
                                                                <span className="text-[10px] text-slate-500">
                                                                    {formatBubbleTime(msg.created_at)}
                                                                </span>
                                                                {isOutbound && renderStatusTick(msg.status)}
                                                            </div>
                                                        </div>

                                                        {/* Reaction Badge */}
                                                        {msg.reaction && !msg.is_deleted && (
                                                            <button
                                                                type="button"
                                                                disabled={isReadOnly}
                                                                onClick={() => handleReact(msg, msg.reaction)}
                                                                title={isReadOnly ? '' : 'Click to remove reaction'}
                                                                className={`mt-0.5 inline-flex items-center px-1.5 py-0.5 rounded-full bg-white border border-slate-200 shadow-sm text-xs ${
                                                                    isOutbound ? 'float-right mr-1' : 'ml-1'
                                                                }`}
                                                            >
                                                                {msg.reaction}
                                                            </button>
                                                        )}
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                ))
                            )}
                        </div>

                        {/* Bottom Composer */}
                        {!isReadOnly && (
                            <div className="bg-white border-t border-slate-200 p-3 space-y-2 relative">
                                {/* Reply Preview Bar */}
                                {replyingTo && (
                                    <div className="flex items-center justify-between gap-3 px-3 py-2 bg-slate-50 border-l-4 border-emerald-500 rounded-lg">
                                        <div className="min-w-0">
                                            <p className="text-[10px] font-bold text-emerald-700">
                                                Replying to {replyingTo.direction === 'outbound' ? 'Yourself' : (selectedContact.name || selectedContact.phone)}
                                            </p>
                                            <p className="text-xs text-slate-600 truncate">
                                                {replyingTo.type === 'image'
                                                    ? '📷 Image'
                                                    : replyingTo.type === 'document'
                                                        ? '📄 Document'
                                                        : replyingTo.content}
                                            </p>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => setReplyingTo(null)}
                                            className="p-1 text-slate-400 hover:text-slate-600"
                                        >
                                            <X className="w-4 h-4" />
                                        </button>
                                    </div>
                                )}

                                {/* Composer Emoji Picker */}
                                {showComposerEmoji && (
                                    <div className="absolute bottom-16 left-3 bg-white border border-slate-200 rounded-2xl p-2 shadow-xl flex flex-wrap gap-1.5 max-w-[260px] z-30">
                                        {COMPOSER_EMOJIS.map((em) => (
                                            <button
                                                key={em}
                                                type="button"
                                                onClick={() => setComposerText((prev) => prev + em)}
                                                className="text-lg hover:scale-125 transition p-1"
                                            >
                                                {em}
                                            </button>
                                        ))}
                                    </div>
                                )}

                                <form onSubmit={handleSendMessage} className="flex items-center gap-2">
                                    <button
                                        type="button"
                                        onClick={() => setShowComposerEmoji((prev) => !prev)}
                                        className="p-2 text-slate-500 hover:text-emerald-600 rounded-full hover:bg-slate-100 transition"
                                    >
                                        <Smile className="w-5 h-5" />
                                    </button>
                                    <input
                                        type="text"
                                        value={composerText}
                                        onChange={(e) => setComposerText(e.target.value)}
                                        placeholder="Type a WhatsApp message..."
                                        className="flex-1 px-4 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-full focus:outline-none focus:border-emerald-500"
                                    />
                                    <button
                                        type="submit"
                                        disabled={!composerText.trim() || sending}
                                        className="p-2.5 rounded-full bg-emerald-500 text-white hover:bg-emerald-600 disabled:opacity-50 disabled:cursor-not-allowed transition shadow-sm"
                                    >
                                        <Send className="w-4 h-4" />
                                    </button>
                                </form>
                            </div>
                        )}
                    </>
                )}
            </div>

            {/* New Chat / Contact Modal */}
            {newChatOpen && (
                <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
                    <div className="bg-white rounded-2xl max-w-sm w-full p-6 shadow-2xl space-y-4">
                        <div className="flex items-center justify-between">
                            <h3 className="text-base font-black text-slate-900">New WhatsApp Chat</h3>
                            <button
                                type="button"
                                onClick={() => setNewChatOpen(false)}
                                className="p-1 text-slate-400 hover:text-slate-600"
                            >
                                <X className="w-4 h-4" />
                            </button>
                        </div>
                        <form onSubmit={(e) => handleCreateContact(e, false)} className="space-y-3">
                            <div>
                                <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">Client Name</label>
                                <input
                                    type="text"
                                    value={newContactForm.name}
                                    onChange={(e) => setNewContactForm({ ...newContactForm, name: e.target.value })}
                                    placeholder="e.g. Aravind"
                                    className="w-full mt-1 px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-emerald-500"
                                />
                            </div>
                            <div>
                                <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">WhatsApp Phone *</label>
                                <input
                                    type="tel"
                                    required
                                    value={newContactForm.phone}
                                    onChange={(e) => setNewContactForm({ ...newContactForm, phone: e.target.value })}
                                    placeholder="e.g. 9876543210"
                                    className="w-full mt-1 px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-emerald-500"
                                />
                            </div>
                            <div className="flex flex-col gap-2 pt-2">
                                <button
                                    type="button"
                                    onClick={(e) => handleCreateContact(e, true)}
                                    disabled={!newContactForm.phone.trim() || sendingTemplate}
                                    className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-50 transition"
                                >
                                    Create & Send vistors_review Template
                                </button>
                                <button
                                    type="submit"
                                    disabled={!newContactForm.phone.trim()}
                                    className="w-full py-2.5 px-4 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold hover:bg-slate-200 disabled:opacity-50 transition"
                                >
                                    Open Chat Only
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* Delete Confirmation Modal */}
            {deleteModalMsg && (
                <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
                    <div className="bg-white rounded-2xl max-w-sm w-full p-6 shadow-2xl space-y-4">
                        <h3 className="text-base font-black text-slate-900">Delete Message?</h3>
                        <p className="text-xs text-slate-500">
                            Choose how you want to delete this message from the chat history.
                        </p>
                        <div className="flex flex-col gap-2 pt-2">
                            <button
                                type="button"
                                onClick={() => handleDelete('everyone')}
                                className="w-full py-2.5 px-4 rounded-xl bg-rose-600 text-white text-xs font-bold hover:bg-rose-700 transition"
                            >
                                Delete for everyone
                            </button>
                            <button
                                type="button"
                                onClick={() => handleDelete('me')}
                                className="w-full py-2.5 px-4 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold hover:bg-slate-200 transition"
                            >
                                Delete for me
                            </button>
                            <button
                                type="button"
                                onClick={() => setDeleteModalMsg(null)}
                                className="w-full py-2 px-4 rounded-xl text-slate-500 text-xs font-bold hover:bg-slate-50 transition"
                            >
                                Cancel
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Image Lightbox Preview */}
            {previewImageUrl && (
                <div
                    onClick={() => setPreviewImageUrl(null)}
                    className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-4"
                >
                    <button
                        type="button"
                        onClick={() => setPreviewImageUrl(null)}
                        className="absolute top-6 right-6 p-2 text-white/80 hover:text-white"
                    >
                        <X className="w-7 h-7" />
                    </button>
                    <img
                        src={previewImageUrl}
                        alt="Full preview"
                        onClick={(e) => e.stopPropagation()}
                        className="max-w-full max-h-[85vh] rounded-xl shadow-2xl object-contain"
                    />
                </div>
            )}
        </div>
    );
};

export default LiveChat;
